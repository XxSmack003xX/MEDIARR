/* MEDIARR — zero-dependency Node server
 * Serves the web app, stores Radarr/Sonarr credentials on disk (config.json),
 * and proxies all API calls so the browser never hits CORS / mixed-content issues.
 *
 * Run:  node server.js     (optionally PORT=xxxx node server.js)
 */
'use strict';
// File reads (music tags, artwork, ffprobe-free scans) run on Node's background threads, 4 by default. On a NAS or
// network share each read waits on the network, so 4 at a time made music scans ~7x slower (2.29). Set before any
// file work starts; UV_THREADPOOL_SIZE in the environment still wins.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '32';
const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const os    = require('os');
const dgram = require('dgram');
const zlib  = require('zlib');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { URL } = require('url');

// Optional: detect ffmpeg/ffprobe once at startup. Used only for transcoding playback (5.1/AC3/DTS → AAC, HEVC/H.265 → H.264).
let FFMPEG = null, FFPROBE = null;
try { const r = spawnSync('ffmpeg', ['-hide_banner', '-version']); if (!r.error && r.status === 0) FFMPEG = 'ffmpeg'; } catch (e) { FFMPEG = null; }
try { const r = spawnSync('ffprobe', ['-hide_banner', '-version']); if (!r.error && r.status === 0) FFPROBE = 'ffprobe'; } catch (e) { FFPROBE = null; }

// Detect a working H.264 hardware encoder by actually test-encoding a tiny clip (safe: only used if it succeeds).
let HWENC = null;
function probeEncoder (rcArgs) {
  try {
    const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=256x144:rate=5:duration=1'].concat(rcArgs, ['-f', 'null', '-']), { timeout: 8000, stdio: 'ignore' });
    return !r.error && r.status === 0;
  } catch (e) { return false; }
}
function detectHwEncoder () {
  if (!FFMPEG) return;
  const candidates = [
    ['h264_nvenc', ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '23', '-b:v', '0']],
    ['h264_qsv', ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '23', '-pix_fmt', 'nv12']],
    ['h264_videotoolbox', ['-c:v', 'h264_videotoolbox', '-b:v', '2M']]
  ];
  for (const [enc, rc] of candidates) { if (probeEncoder(rc)) { HWENC = enc; break; } }
  if (HWENC) { try { console.log('[mediarr] hardware video encoder detected: ' + HWENC); } catch (e) {} }
}
detectHwEncoder();
const ENC_PRESET = { balanced: 'veryfast', faster: 'superfast', fastest: 'ultrafast', quality: 'fast' };

// HLS transcode sessions (used for iPhone/iPad, which only reliably play transcoded streams via HLS).
const HLS_ROOT = path.join(os.tmpdir(), 'mediarr-hls');
const hlsSessions = new Map();   // sid -> seekable HLS/remux/transcode session
const liveTranscodes = new Map(); // tid -> non-HLS ffmpeg fallback session
const castTokens = new Map();     // short-lived bearer URLs that a TV can fetch without the browser session cookie
const dlnaDevices = new Map();    // SSDP-discovered MediaRenderers, keyed by opaque id
try { fs.rmSync(HLS_ROOT, { recursive: true, force: true }); } catch (e) {}
try { fs.mkdirSync(HLS_ROOT, { recursive: true }); } catch (e) {}
function hlsCleanup (sid) {
  const s = hlsSessions.get(sid); if (!s) return;
  try { s.ff.kill('SIGKILL'); } catch (e) {}
  for (const f of (s.fills || new Map()).values()) { try { f.kill('SIGKILL'); } catch (e) {} }
  try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch (e) {}
  hlsSessions.delete(sid);
  // a watch party's shared session is reachable under each viewer's own id
  if (s.views) for (const k of s.views.keys()) if (hlsSessions.get(k) === s) hlsSessions.delete(k);
  if (s.shareKey && hlsShared.get(s.shareKey) === s) hlsShared.delete(s.shareKey);
}
const hlsShared = new Map();   // watch party + file + options → one shared HLS session (2.17.2)
const hlsShareKey = (partyId, inputUrl, aidx, ac, q, vc) => [partyId, inputUrl, aidx == null || aidx === '' ? '' : String(parseInt(aidx, 10) || 0), ac === '2' ? '2' : '', ['orig', '1080', '720', '480'].includes(q) ? q : 'orig', vc ? '1' : ''].join('|');
// a host starting a party: guests join the stream the host already has
function hlsAdopt (sid, partyId, rel) {
  const s = hlsSessions.get(sid);
  if (!s || s.shareKey || !s.views) return;
  const cfg = readConfig().webdav, inputUrl = mediaInput(cfg, rel);
  if (!inputUrl || inputUrl !== s.inputUrl) return;
  const key = hlsShareKey(partyId, s.inputUrl, s.aidx, s.ac, s.q, s.vc);
  if (!hlsShared.has(key)) { s.shareKey = key; hlsShared.set(key, s); }
}
setInterval(() => { const now = Date.now(); for (const [sid, s] of hlsSessions) { if (now - s.last > 120000) hlsCleanup(sid); } }, 30000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [token, s] of castTokens) if (!s || s.expires <= now) castTokens.delete(token);
  for (const [id, d] of dlnaDevices) if (!d || d.expires <= now) dlnaDevices.delete(id);
}, 60000).unref();

const PORT        = process.env.PORT || 7575;
const HOST        = process.env.HOST || '0.0.0.0';
const ROOT        = __dirname;
const DOCKER_SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
const APP_VERSION = process.env.MEDIARR_VERSION || appVersionSafe();
const UPDATE_REPO_ENV = String(process.env.MEDIARR_UPDATE_REPO || '').trim();
const UPDATE_API_BASE = String(process.env.MEDIARR_UPDATE_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
// Persistent state can live outside the application directory. This keeps the
// traditional non-Docker layout unchanged, while Docker can mount /data.
const DATA_DIR    = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : ROOT;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
/* History, per-user state and sessions live in DATA_DIR/mediarr.db (see store.js).
   The first launch of 2.2 moves the old JSON files into it, verifies every record,
   keeps a restorable backup of them, and then deletes them. */
let store;
try { store = require('./store').open(DATA_DIR, { log: m => console.log('  ' + m) }); }
catch (e) { console.error('\n  Could not open the MEDIARR database: ' + e.message + '\n'); process.exit(1); }
let STORE_MIGRATION = null;
try {
  STORE_MIGRATION = store.migrateLegacy(path.join(DATA_DIR, 'backups'), ['config.json', 'users.json', 'favorites.json', 'rss.json', 'autoadd.json']);
} catch (e) { console.error('  [migration] unexpected error, old files kept: ' + e.message); }
/* Music player library (2.7): scans the configured music folders into mediarr.db. */
/* Online music metadata (2.8): MusicBrainz + Cover Art Archive, then Deezer. */
const MUSIC_ONLINE_DEFAULTS = { enabled: true, musicbrainz: true, deezer: true, preferOnlineArt: false };
function musicOnlineConfig (c) {
  const o = Object.assign({}, MUSIC_ONLINE_DEFAULTS, ((c || readConfig()).music || {}).online || {});
  for (const k of Object.keys(MUSIC_ONLINE_DEFAULTS)) o[k] = !!o[k];
  return o;
}
/* Lyrics (2.12): shown in the music player; looked up on LRCLIB when the song has none of its own. */
const MUSIC_LYRICS_DEFAULTS = { enabled: true, online: true };
function musicLyricsConfig (c) {
  const o = Object.assign({}, MUSIC_LYRICS_DEFAULTS, ((c || readConfig()).music || {}).lyrics || {});
  for (const k of Object.keys(MUSIC_LYRICS_DEFAULTS)) o[k] = !!o[k];
  return o;
}
/* Direct music links (2.10): per-user keys that only play music, each with an adjustable expiry. */
const LINK_HOURS = [1, 24, 168, 720, 2160, 8760, 0];   // 1 hour … 1 year, 0 = never
const LINK_MAX_DAYS = [1, 7, 30, 90, 365, 0];          // admin limit, 0 = no limit
function musicLinksPolicy (c) {
  const l = Object.assign({ enabled: true, maxDays: 30, defaultDays: 7 }, ((c || readConfig()).music || {}).links || {});
  const maxDays = LINK_MAX_DAYS.includes(Number(l.maxDays)) ? Number(l.maxDays) : 30;
  let defaultDays = [1, 7, 30, 90, 365, 0].includes(Number(l.defaultDays)) ? Number(l.defaultDays) : 7;
  if (maxDays && (!defaultDays || defaultDays > maxDays)) defaultDays = maxDays;
  return { enabled: l.enabled !== false, maxDays, defaultDays };
}
function linkExpiryFor (hours, policy) {
  hours = Number(hours);
  if (!LINK_HOURS.includes(hours)) return { error: 'Choose how long the key should work' };
  if (hours === 0 && policy.maxDays) return { error: 'Keys that never expire aren’t allowed. The longest allowed is ' + (policy.maxDays === 1 ? '1 day' : policy.maxDays + ' days') + '.' };
  if (policy.maxDays && hours > policy.maxDays * 24) return { error: 'The longest allowed is ' + (policy.maxDays === 1 ? '1 day' : policy.maxDays + ' days') + '.' };
  return { expires: hours ? Date.now() + hours * 3600 * 1000 : 0 };
}
function musicKeyOut (k, withKey) {
  const o = { id: k.id, label: k.label, created: k.created, expires: k.expires, lastUsed: k.lastUsed, uses: k.uses, expired: !!(k.expires && k.expires <= Date.now()) };
  if (withKey) o.key = k.key; else o.username = k.username;
  return o;
}
// Public links: /music/d/<key>/t/<track>/<name>.<ext>, /music/d/<key>/album/<id>.m3u8, /music/d/<key>/playlist/<id>.m3u8
async function musicDirect (req, res, u) {
  const m = u.pathname.match(/^\/music\/d\/(ml_[a-f0-9]{48})\/(t|album|playlist)\/([a-f0-9]{16})(?:\.m3u8?|\/[^/]*)?$/);
  const plain = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); return res.end(msg + '\n'); };
  if (!m) return plain(404, 'Not found');
  const policy = musicLinksPolicy();
  if (!policy.enabled) return plain(403, 'Direct music links are turned off on this server.');
  const k = store.musicKeys.byKey(m[1]);
  if (!k) return plain(404, 'This link isn’t valid. It may have been revoked.');
  if (k.expires && k.expires <= Date.now()) return plain(410, 'This link has expired. Ask for a new one, or extend the key in Music settings → Direct links.');
  const owner = readUsers().users.find(x => x.username.toLowerCase() === String(k.username).toLowerCase());
  if (!owner || !userApproved(owner)) return plain(403, 'This link’s owner no longer has access.');
  const q = u.searchParams, fmt = q.get('format') === 'mp3' ? 'mp3' : '';
  const prefs = musicPrefs(owner.username);
  const mode = musicLib.MODES.includes(q.get('m')) ? q.get('m') : prefs.mode;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method === 'GET' && !(req.headers.range && !/^bytes=0-/.test(req.headers.range))) { try { store.musicKeys.used(k.id, clientIp(req)); } catch (_) {} }
  if (m[2] === 't') {
    const t = musicLib.getTrack(m[3]);
    if (!t || !t.ok) return plain(404, 'That song isn’t in the music library any more.');
    const ext = fmt === 'mp3' ? 'mp3' : (t.container || 'audio');
    const fname = ([t.artist, t.title].filter(Boolean).join(' - ') || 'track').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 150) + '.' + ext;
    res.setHeader('Content-Disposition', "inline; filename=\"" + fname.replace(/[^\x20-\x7e]/g, '_') + "\"; filename*=UTF-8''" + encodeURIComponent(fname));
    const sq = new URLSearchParams(); if (fmt === 'mp3' && t.container !== 'mp3') sq.set('tc', '1');
    return musicLib.stream(req, res, m[3], sq);
  }
  // playlists for players (VLC, foobar2000, Kodi, phones): every song is a direct link with the same key
  let name = '', list = [];
  if (m[2] === 'album') { const a = musicLib.album(mode, m[3], owner.username); if (!a) return plain(404, 'That album isn’t in the music library any more.'); name = a.album.a + ' - ' + a.album.t; list = a.tracks; }
  else { const pl = store.music.playlist(owner.username, m[3]); if (!pl) return plain(404, 'That playlist doesn’t exist any more.'); name = pl.name; list = musicLib.tracksByIds(mode, pl.items, owner.username); }
  const base = requestBaseUrl(req) + '/music/d/' + k.key + '/t/';
  const lines = ['#EXTM3U', '#PLAYLIST:' + name.replace(/[\r\n]+/g, ' ')];
  for (const t of list) {
    const ext = fmt === 'mp3' ? 'mp3' : (t.x || 'audio');
    const fname = ([t.a, t.t].filter(Boolean).join(' - ') || 'track').replace(/[\\/:*?"<>|\r\n#]+/g, ' ').trim().slice(0, 120) + '.' + ext;
    lines.push('#EXTINF:' + Math.round(t.d || 0) + ',' + [t.a, t.t].filter(Boolean).join(' - ').replace(/[\r\n]+/g, ' '));
    lines.push(base + t.id + '/' + encodeURIComponent(fname) + (fmt ? '?format=mp3' : ''));
  }
  const fname = name.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 120) + '.m3u8';
  res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': "inline; filename=\"" + fname.replace(/[^\x20-\x7e]/g, '_') + "\"; filename*=UTF-8''" + encodeURIComponent(fname) });
  return res.end(req.method === 'HEAD' ? undefined : lines.join('\n') + '\n');
}
const musicMeta = require('./music-meta').createMetaFetcher({
  store, dataDir: DATA_DIR, upstream, version: APP_VERSION,
  getConfig: () => musicOnlineConfig(),
  log: m => console.log('  ' + m),
  onChange: () => { try { musicLib.metaChanged(); realtimePush('music.meta', { at: Date.now() }); } catch (_) {} }
});
const musicLib = require('./music').createMusicLibrary({
  store, dataDir: DATA_DIR, meta: musicMeta,
  getConfig: () => { const m = readConfig().music || {}; return Object.assign({}, m, { folders: normalizeMusicFolders(m.folders) }); },
  ffmpeg: () => FFMPEG, ffprobe: () => FFPROBE,
  log: m => console.log('  ' + m),
  onScanDone: r => {
    try { realtimePush('music.scan', { tracks: r.tracks, added: r.added, removed: r.removed, failed: r.failed }); } catch (_) {}
    if (r.error) try { logError('music', 'Music library scan failed', r.error); } catch (_) {}
  }
});
const musicLyrics = require('./music-lyrics').createLyrics({
  store, upstream, version: APP_VERSION, tags: require('./music-tags'),
  ffprobe: () => FFPROBE, getConfig: () => musicLyricsConfig(),
  log: m => console.log('  ' + m)
});
const PUBLIC_DIR  = path.join(ROOT, 'public');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const USERS_PATH  = path.join(DATA_DIR, 'users.json');
const FAVS_PATH   = path.join(DATA_DIR, 'favorites.json');
const AUTOADD_PATH = path.join(DATA_DIR, 'autoadd.json');
const CINEMETA    = String(process.env.MEDIARR_CINEMETA_URL || 'https://v3-cinemeta.strem.io').replace(/\/+$/, '');   // override for tests
const TMDB        = String(process.env.MEDIARR_TMDB_URL || 'https://api.themoviedb.org/3').replace(/\/+$/, '');   // override for tests
const HEALTH_INTERVAL_MS = 60 * 1000;   // background check cadence
const MAX_EVENTS  = 300;                // cap stored outage events
const SESSION_MS  = (Number(process.env.SESSION_HOURS) || 1) * 3600 * 1000;   // login token lifetime (default 1 hour)
const MAX_ADDS_LOG = 3000;

const DEFAULT_CONFIG = {
  radarr: { url: '', apiKey: '', qualityProfileId: '', rootFolderPath: '' },
  sonarr: { url: '', apiKey: '', qualityProfileId: '', rootFolderPath: '' },
  lidarr: { url: '', apiKey: '', qualityProfileId: '', metadataProfileId: '', rootFolderPath: '', monitor: 'all' },
  tmdb:   { apiKey: '' },
  spotify: { clientId: '', clientSecret: '', redirectUri: '' },   // the admin's Spotify app; people link their own accounts
  plex:   { url: '', token: '', clientId: '' },
  webdav: { source: 'webdav', localPath: '', url: '', username: '', password: '', folder: '', mode: 'redirect', transcode: false, encSpeed: 'balanced', hwAccel: 'auto' },   // source: 'webdav' | 'local'   // encSpeed: balanced|faster|fastest|quality; hwAccel: auto|off
  playback: { autoSelect: true, pathMappings: [] },   // automatic playback + Arr-root -> media-source path mappings
  player: { seekPreviews: true, watchTogether: true, subLangs: 'en', opensubtitles: { apiKey: '', username: '', password: '' } },   // video player extras (2.14)
  videoLinks: { enabled: true, maxDays: 30, defaultDays: 7, users: true, convert: true, convertCacheGB: 50, convertKeepDays: 14 },   // direct movie and TV links (2.16); users = non-admins may make them; convert* (2.23): converted links
  mediaHealth: { schedule: 'off', analyzeFirst: true, blocklist: true, autoRepair: false },   // Library health (2.20)
  plexCare: { dataPath: '', autoOptimize: 'off', threshold: 15, onlyIdle: true },   // Plex maintenance (2.21)
  watchHistory: { enabled: true, plex: true, mediarr: true, links: true, minSeconds: 30, watchedPercent: 85, keepDays: 0 },   // watch history (2.24)
  downloadGuard: { mode: 'remove', action: 'blocklist', graceMinutes: 10, fixImports: true, checks: { dangerous: true, encrypted: true, noVideo: true, wrongName: true, notUpgrade: true, importBlocked: true } },   // SABnzbd download checks for Radarr/Sonarr (2.27)
  arrCare: { schedule: 'off', keep: 10, copyTo: '', removeFromApps: false, backupBeforeDefrag: true, folders: { radarr: '', sonarr: '', lidarr: '' } },   // Radarr/Sonarr/Lidarr backups and defragmenting (2.25)
  realtime: { webhookToken: '', setupComplete: false },
  ui:     { loginTheme: 'tron' },  // login background theme: 'tron' | 'earth' | 'rain' | 'random'
  donate: { url: '', label: '' },  // PayPal donate link; when set, a Donate button appears for everyone
  autoAdd: { intervalMinutes: 5, minRuntime: 0 },
  libraryCache: { enabled: true, intervalMinutes: 360 },
  notify: { enabled: false, targets: [], events: { added: true, downloaded: true, pastDownloaded: true, rss: true, blocked: true, jobs: true, errors: true, serviceDown: true, login: false },
            media: { enabled: true, artwork: 'poster', links: { imdb: true, tmdb: true, trakt: true, tvdb: false, letterboxd: false, musicbrainz: true } } },   // media cards (2.17)
  music: { folders: [], scanIntervalHours: 12, transcodeKbps: 256, online: { enabled: true, musicbrainz: true, deezer: true, preferOnlineArt: false }, links: { enabled: true, maxDays: 30, defaultDays: 7 }, lyrics: { enabled: true, online: true } },   // music player (2.7): folders scanned recursively for audio
  sab: { url: '', apiKey: '' },   // SABnzbd — queue + history, visible to every signed-in user
  backup: { onChange: true, everyDays: 7, keep: 20 },   // auto-snapshot of all settings
  shell: { enabled: false, commands: [] },   // admin-defined restart/maintenance commands
  dockerControl: { enabled: false, allowedContainers: ['plex', 'radarr', 'sonarr'] },   // admin-only start/stop/restart/update via Docker Engine API
  update: { repo: '', enabled: true },   // GitHub owner/repo; official images bake this in via MEDIARR_UPDATE_REPO
  rss: { enabled: false, feeds: [], intervalMinutes: 30, addMovies: true, addSeries: true, maxPerRun: 15, minYear: 0 },
  plexBlock: { enabled: false, ips: [], message: 'This device is not permitted to stream. Please contact the server owner.' }   // background library scan; minimum 60 minutes  // minutes between each add; minRuntime = skip titles shorter than this (0 = off)
};
const LOGIN_THEMES = ['tron', 'earth', 'rain', 'random'];
/* The *arr services MEDIARR talks to. Lidarr (music) uses API v1 and adds artists. */
const ARR_SERVICES = ['radarr', 'sonarr', 'lidarr'];
const ARR_META = {
  radarr: { label: 'Radarr', api: '/api/v3', list: 'movie',  kind: 'movie'  },
  sonarr: { label: 'Sonarr', api: '/api/v3', list: 'series', kind: 'series' },
  lidarr: { label: 'Lidarr', api: '/api/v1', list: 'artist', kind: 'artist' }
};
function svcParam (v, allowed) { v = String(v || '').toLowerCase(); return (allowed || ARR_SERVICES).includes(v) ? v : 'radarr'; }
function arrConfigured (svc) { const c = readConfig()[svc]; return !!(c && c.url && c.apiKey); }

/* ---------- config persistence ---------- */
let _cfgCache = null, _cfgMtime = 0;
function readConfig () {
  try {
    // Cheap mtime check: re-parse only when config.json actually changed.
    const st = fs.statSync(CONFIG_PATH);
    if (_cfgCache && st.mtimeMs === _cfgMtime) return _cfgCache;
    const c = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    _cfgMtime = st.mtimeMs;
    return (_cfgCache = {
      radarr: Object.assign({}, DEFAULT_CONFIG.radarr, c.radarr),
      lidarr: Object.assign({}, DEFAULT_CONFIG.lidarr, c.lidarr),
      sonarr: Object.assign({}, DEFAULT_CONFIG.sonarr, c.sonarr),
      tmdb:   Object.assign({}, DEFAULT_CONFIG.tmdb, c.tmdb),
      spotify: Object.assign({}, DEFAULT_CONFIG.spotify, c.spotify),
      plex:   Object.assign({}, DEFAULT_CONFIG.plex, c.plex),
      webdav: Object.assign({}, DEFAULT_CONFIG.webdav, c.webdav),
      playback: Object.assign({}, DEFAULT_CONFIG.playback, c.playback),
      player: Object.assign({}, DEFAULT_CONFIG.player, c.player),
      videoLinks: Object.assign({}, DEFAULT_CONFIG.videoLinks, c.videoLinks),
      mediaHealth: Object.assign({}, DEFAULT_CONFIG.mediaHealth, c.mediaHealth),
      plexCare: Object.assign({}, DEFAULT_CONFIG.plexCare, c.plexCare),
      watchHistory: Object.assign({}, DEFAULT_CONFIG.watchHistory, c.watchHistory),
      downloadGuard: Object.assign({}, DEFAULT_CONFIG.downloadGuard, c.downloadGuard, { checks: Object.assign({}, DEFAULT_CONFIG.downloadGuard.checks, (c.downloadGuard || {}).checks) }),
      arrCare: Object.assign({}, DEFAULT_CONFIG.arrCare, c.arrCare, { folders: Object.assign({}, DEFAULT_CONFIG.arrCare.folders, (c.arrCare || {}).folders) }),
      realtime: Object.assign({}, DEFAULT_CONFIG.realtime, c.realtime),
      ui:     Object.assign({}, DEFAULT_CONFIG.ui, c.ui),
      donate: Object.assign({}, DEFAULT_CONFIG.donate, c.donate),
      autoAdd: Object.assign({}, DEFAULT_CONFIG.autoAdd, c.autoAdd),
      libraryCache: Object.assign({}, DEFAULT_CONFIG.libraryCache, c.libraryCache),
      plexBlock: Object.assign({}, DEFAULT_CONFIG.plexBlock, c.plexBlock),
      rss: Object.assign({}, DEFAULT_CONFIG.rss, c.rss),
      netflix: Object.assign({}, c.netflix),
      ftp: Object.assign({}, c.ftp),
      speedtest: Object.assign({}, c.speedtest),
      shell: Object.assign({}, DEFAULT_CONFIG.shell, c.shell),
      dockerControl: Object.assign({}, DEFAULT_CONFIG.dockerControl, c.dockerControl),
      update: Object.assign({}, DEFAULT_CONFIG.update, c.update),
      notify: Object.assign({}, DEFAULT_CONFIG.notify, c.notify),
      backup: Object.assign({}, DEFAULT_CONFIG.backup, c.backup),
      music: Object.assign({}, DEFAULT_CONFIG.music, c.music),
      sab: Object.assign({}, DEFAULT_CONFIG.sab, c.sab)
    });
  } catch (e) {
    // config.json is missing or corrupt — try to rescue it from the newest backup
    if (!_cfgRescueTried && fs.existsSync(CONFIG_PATH)) {
      _cfgRescueTried = true;
      try {
        const rescued = rescueConfigFromBackup();
        if (rescued) { _cfgCache = null; _cfgMtime = 0; return readConfig(); }
      } catch (_) {}
    }
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
}
let _cfgRescueTried = false;
// Pull config.json out of the most recent backup that contains one.
function rescueConfigFromBackup () {
  let list = [];
  try { list = fs.readdirSync(BACKUP_DIR).filter(f => /^mediarr-config-.*\.json$/.test(f)).sort().reverse(); } catch (e) { return false; }
  for (const f of list) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, f), 'utf8'));
      if (d && d.files && d.files['config.json']) {
        try { fs.copyFileSync(CONFIG_PATH, CONFIG_PATH + '.corrupt'); } catch (_) {}
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(d.files['config.json'], null, 2));
        console.log('[mediarr] config.json was unreadable — restored from backup ' + f);
        try { logError('config', 'config.json was corrupt and was restored from a backup', f); } catch (_) {}
        return true;
      }
    } catch (_) {}
  }
  return false;
}
function writeConfig (c) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(c, null, 2));
  _cfgCache = null; _cfgMtime = 0;   // force a re-read on the next call
  try { backupOnChange('change'); } catch (e) {}
}
// Never send raw API keys back to the browser.
function sanitize (c) {
  const out = {};
  for (const svc of ['radarr', 'sonarr']) {
    out[svc] = {
      url: c[svc].url,
      hasKey: !!c[svc].apiKey,
      qualityProfileId: c[svc].qualityProfileId,
      rootFolderPath: c[svc].rootFolderPath
    };
  }
  out.lidarr = { url: c.lidarr.url, hasKey: !!c.lidarr.apiKey, qualityProfileId: c.lidarr.qualityProfileId, metadataProfileId: c.lidarr.metadataProfileId, rootFolderPath: c.lidarr.rootFolderPath, monitor: c.lidarr.monitor || 'all' };
  out.tmdb = { hasKey: !!c.tmdb.apiKey };
  { const sp = c.spotify || {}; out.spotify = { clientId: sp.clientId || '', hasSecret: !!sp.clientSecret, redirectUri: sp.redirectUri || '', configured: !!(sp.clientId && sp.clientSecret) }; }
  out.plex = { url: c.plex.url, hasKey: !!c.plex.token };
  out.webdav = { source: (c.webdav.source === 'local' ? 'local' : 'webdav'), localPath: c.webdav.localPath || '', url: c.webdav.url, username: c.webdav.username, folder: c.webdav.folder, mode: wmode(c.webdav.mode), transcode: !!c.webdav.transcode, ffmpeg: !!FFMPEG, ffprobe: !!FFPROBE, hasAuth: !!(c.webdav.username && c.webdav.password), encSpeed: c.webdav.encSpeed || 'balanced', hwAccel: c.webdav.hwAccel || 'auto', hwEncoder: HWENC || '' };
  out.playback = { autoSelect: !(c.playback && c.playback.autoSelect === false), pathMappings: normalizePathMappings(c.playback && c.playback.pathMappings) };
  out.realtime = { setupComplete: !!(c.realtime && c.realtime.setupComplete) };
  out.ui = { loginTheme: (c.ui && c.ui.loginTheme) || 'tron' };
  out.donate = { url: (c.donate && c.donate.url) || '', label: (c.donate && c.donate.label) || '' };
  out.sab = { url: c.sab.url, hasKey: !!c.sab.apiKey };
  out.videoLinks = videoLinks.policy(c);
  { const m = c.music || {}; out.music = { folders: normalizeMusicFolders(m.folders), scanIntervalHours: Number.isFinite(Number(m.scanIntervalHours)) ? Number(m.scanIntervalHours) : 12, transcodeKbps: Number(m.transcodeKbps) || 256, online: musicOnlineConfig(c), links: musicLinksPolicy(c), lyrics: musicLyricsConfig(c), configured: normalizeMusicFolders(m.folders).length > 0 }; }
  out.backup = { onChange: !(c.backup && c.backup.onChange === false),
                 everyDays: Math.max(0, Number((c.backup && c.backup.everyDays)) || 0),
                 keep: Math.max(1, Number((c.backup && c.backup.keep)) || 20) };
  out.notify = { enabled: !!(c.notify && c.notify.enabled),
                 targets: ((c.notify && c.notify.targets) || []).map(t => ({ id: t.id, kind: t.kind, name: t.name, url: maskUrl(t.url), enabled: t.enabled !== false })),
                 events: Object.assign({}, DEFAULT_CONFIG.notify.events, (c.notify && c.notify.events) || {}) };
  out.shell = { enabled: !!(c.shell && c.shell.enabled),
                commands: ((c.shell && c.shell.commands) || []).map(x => ({ id: x.id, name: x.name, cmd: x.cmd, confirm: x.confirm !== false })) };
  out.dockerControl = { enabled: !!(c.dockerControl && c.dockerControl.enabled),
                        allowedContainers: normalizeDockerAllowed(c.dockerControl && c.dockerControl.allowedContainers) };
  out.update = { enabled: !(c.update && c.update.enabled === false), repo: UPDATE_REPO_ENV || ((c.update && c.update.repo) || '') };
  out.rss = { enabled: !!(c.rss && c.rss.enabled), feeds: (c.rss && Array.isArray(c.rss.feeds)) ? c.rss.feeds : [],
              intervalMinutes: Math.max(10, Number((c.rss && c.rss.intervalMinutes)) || 30),
              addMovies: !(c.rss && c.rss.addMovies === false), addSeries: !(c.rss && c.rss.addSeries === false),
              maxPerRun: Math.max(1, Number((c.rss && c.rss.maxPerRun)) || 15), minYear: Number((c.rss && c.rss.minYear)) || 0 };
  out.plexBlock = { enabled: !!(c.plexBlock && c.plexBlock.enabled),
                    ips: (c.plexBlock && Array.isArray(c.plexBlock.ips)) ? c.plexBlock.ips : [],
                    message: (c.plexBlock && c.plexBlock.message) || '' };
  out.libraryCache = { enabled: !(c.libraryCache && c.libraryCache.enabled === false),
                       intervalMinutes: Math.max(60, Number((c.libraryCache && c.libraryCache.intervalMinutes)) || 360) };
  out.autoAdd = { intervalMinutes: (c.autoAdd && c.autoAdd.intervalMinutes != null) ? Number(c.autoAdd.intervalMinutes) : 5,
                  minRuntime: (c.autoAdd && c.autoAdd.minRuntime != null) ? Number(c.autoAdd.minRuntime) : 0 };
  return out;
}
function normUrl (u) { return (u || '').trim().replace(/\/+$/, ''); }
// Music folders: absolute paths only, de-duplicated, at most 50.
function normalizeMusicFolders (raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/\r?\n/);
  const out = [];
  for (let f of list) {
    f = String(f || '').trim().replace(/^["']|["']$/g, '');
    if (!f || f.length > 1024 || f.includes('\0') || !path.isAbsolute(f)) continue;
    f = path.resolve(f);
    if (!out.includes(f)) out.push(f);
    if (out.length >= 50) break;
  }
  return out;
}
function normalizePathMappings (raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const x of list.slice(0, 50)) {
    if (!x) continue;
    const service = ['radarr','sonarr','all'].includes(String(x.service || '').toLowerCase()) ? String(x.service).toLowerCase() : 'all';
    const arrRoot = slashMediaPath(x.arrRoot || '').trim();
    if (!arrRoot) continue;
    const targetPrefix = safeSegments(slashMediaPath(x.targetPrefix || '')).join('/');
    out.push({
      id: String(x.id || crypto.randomBytes(5).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || crypto.randomBytes(5).toString('hex'),
      name: String(x.name || '').trim().slice(0, 80),
      service,
      arrRoot,
      targetPrefix,
      enabled: x.enabled !== false
    });
  }
  return out;
}

/* ---------- Plex sign-in (OAuth PIN flow) ---------- */
// A stable client identifier is required across pin creation, authorization and polling.
function ensurePlexClientId () {
  const c = readConfig();
  if (c.plex.clientId && /^[a-f0-9-]{16,}$/i.test(c.plex.clientId)) return c.plex.clientId;
  const id = (crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'));
  c.plex.clientId = id; writeConfig(c);
  return id;
}
function plexHeaders (clientId, token) {
  const h = {
    'X-Plex-Product': 'MEDIARR',
    'X-Plex-Version': appVersionSafe(),
    'X-Plex-Client-Identifier': clientId,
    'X-Plex-Device': 'MEDIARR',
    'X-Plex-Platform': 'Web',
    'Accept': 'application/json'
  };
  if (token) h['X-Plex-Token'] = token;
  return h;
}
function appVersionSafe () { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '1.0'; } catch (e) { return '1.0'; } }

/* ---------- per-user Plex account (watchlist / history / stats) ---------- */
const PLEX_DISCOVER = process.env.PLEX_DISCOVER_URL || 'https://discover.provider.plex.tv';
const PLEX_METADATA = 'https://metadata.provider.plex.tv';
function getUserPlex (username) { const u = findUser(username); return (u && u.plex) || null; }
function setUserPlex (username, plex) {
  const data = readUsers();
  const u = data.users.find(x => x.username.toLowerCase() === String(username).toLowerCase());
  if (!u) return false;
  if (plex) {
    const prev = u.plex || {}, next = Object.assign({}, plex);
    if (next.accountId == null) {
      if (prev.accountId != null) next.accountId = prev.accountId;
      else if (next.rootToken && next.token && next.rootToken === next.token && next.id != null) next.accountId = next.id;
    }
    u.plex = next;
  } else delete u.plex;
  writeUsers(data); return true;
}
// Some plex.tv endpoints answer XML no matter what Accept says, so keep the raw text
// and parse attributes when JSON isn't available.
function xmlAttrs (text, tag) {
  const out = [];
  const re = new RegExp('<' + tag + '\\b([^>]*?)\\/?>', 'gi');
  let m;
  while ((m = re.exec(text))) {
    const attrs = {}; const are = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g; let a;
    while ((a = are.exec(m[1]))) attrs[a[1]] = a[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    out.push(attrs);
  }
  return out;
}
async function plexJson (url, token, method) {
  try {
    const up = await upstream(url, { method: method || 'GET', headers: plexHeaders(ensurePlexClientId(), token) });
    const txt = up.body ? up.body.toString('utf8') : '';
    let data = null;
    if (txt && txt.trim()[0] !== '<') { try { data = JSON.parse(txt); } catch (_) {} }
    if (up.status < 200 || up.status >= 300) {
      let msg = '';
      if (data) msg = (data.Error && data.Error.message) || data.message || '';
      if (!msg && txt) msg = txt.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
      return { ok: false, status: up.status, message: msg, text: txt };
    }
    return { ok: true, data: data || {}, text: txt };
  } catch (e) { return { ok: false, status: 0, message: e.message, text: '' }; }
}
function plexErr (r, what) {
  return what + ' (HTTP ' + r.status + (r.message ? ': ' + r.message : '') + ')';
}
function plexItemsFrom (data) {
  const mc = (data && data.MediaContainer) || {};
  return mc.Metadata || [];
}
// Plex's watchlist actions key off the last segment of the item GUID
// (e.g. plex://movie/5d776be17a53e9001e732ab9 -> 5d776be17a53e9001e732ab9).
function plexActionKey (m) {
  if (m && m.guid) { const seg = String(m.guid).split('/').filter(Boolean).pop(); if (seg) return seg; }
  return (m && m.ratingKey) || '';
}
// Normalise a Plex item into what the UI needs (with proxied artwork).
function plexCard (m, host) {
  const thumb = m.thumb || m.grandparentThumb || m.parentThumb || '';
  return {
    ratingKey: plexActionKey(m), guid: m.guid || '',
    type: m.type || '', title: m.title || '',
    show: m.grandparentTitle || '',
    season: (m.parentIndex != null ? Number(m.parentIndex) : null),
    episode: (m.index != null && m.type === 'episode' ? Number(m.index) : null),
    year: m.year || (m.originallyAvailableAt ? String(m.originallyAvailableAt).slice(0, 4) : ''),
    summary: (m.summary || '').slice(0, 400),
    rating: m.rating || m.audienceRating || null,
    duration: m.duration || 0,
    viewOffset: Number(m.viewOffset) || 0,
    viewCount: Number(m.viewCount) || 0,
    viewedAt: m.viewedAt ? m.viewedAt * 1000 : null,
    localRatingKey: m.ratingKey || '',
    key: m.key || (m.ratingKey ? '/library/metadata/' + m.ratingKey : ''),
    ids: (typeof mediaGuidIds === 'function') ? mediaGuidIds(m) : { imdbId:'', tmdbId:null, tvdbId:null },
    art: thumb ? ('/api/plex/img?h=' + host + '&p=' + encodeURIComponent(thumb)) : '',
    absArt: /^https?:\/\//i.test(thumb)
  };
}
async function plexWatchlist (username, res) {
  const px = getUserPlex(username);
  if (!px || !px.token) return sendJSON(res, 400, { message: 'Not signed in to Plex' });
  // Plex Discover rejects large container sizes ("Invalid value provided for x-plex-container-size"),
  // so page through in small chunks instead of asking for everything at once.
  const PAGE = 20, MAX_PAGES = 15;
  const items = [];
  let last = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = PLEX_DISCOVER + '/library/sections/watchlist/all'
      + '?includeCollections=1&includeExternalMedia=1&includeAdvanced=1&includeMeta=1'
      + '&X-Plex-Container-Start=' + (page * PAGE) + '&X-Plex-Container-Size=' + PAGE;
    const r = await plexJson(url, px.token);
    if (!r.ok) {
      if (items.length) break;                      // partial results are still useful
      return sendJSON(res, 502, { message: plexErr(r, 'Plex watchlist unavailable') });
    }
    last = r.data;
    const batch = plexItemsFrom(r.data);
    items.push.apply(items, batch);
    const total = Number(((r.data || {}).MediaContainer || {}).totalSize || 0);
    if (batch.length < PAGE || (total && items.length >= total)) break;
  }
  sendJSON(res, 200, { items: items.map(m => plexCard(m, 'meta')), total: Number(((last || {}).MediaContainer || {}).totalSize || items.length) });
}
async function plexWatchlistAction (username, body, add, res) {
  const px = getUserPlex(username);
  if (!px || !px.token) return sendJSON(res, 400, { message: 'Not signed in to Plex' });
  let key = String(body.ratingKey || '').trim();
  if (!key) {
    const q = String(body.title || '').trim();
    if (!q) return sendJSON(res, 400, { message: 'Nothing to add' });
    const isShow = body.type === 'series' || body.type === 'show';
    const enc = encodeURIComponent(q);
    const types = isShow ? 'tv' : 'movies';
    // Shape taken from python-plexapi's searchDiscover(): searchProviders is required,
    // otherwise Discover answers 404 "Missing library search".
    const attempts = [
      PLEX_DISCOVER + '/library/search?query=' + enc + '&limit=10&searchTypes=' + types + '&searchProviders=discover&includeMetadata=1',
      PLEX_DISCOVER + '/library/search?query=' + enc + '&limit=10&searchTypes=movies,tv&searchProviders=discover&includeMetadata=1',
      PLEX_DISCOVER + '/library/search?query=' + enc + '&limit=10&searchTypes=movies,tv&searchProviders=discover,PLEXAVOD&includeMetadata=1'
    ];
    let results = [], lastErr = null;
    for (const url of attempts) {
      const s = await plexJson(url, px.token);
      if (!s.ok) { lastErr = s; continue; }
      const mc = (s.data || {}).MediaContainer || {};
      const groups = [].concat(mc.SearchResults || [], mc.SearchResult || []);
      // Prefer the "external" (Discover) group, then fall back to every group.
      const external = groups.filter(g => g && g.id === 'external');
      for (const g of (external.length ? external : groups)) {
        const hits = g.SearchResult || (g.Metadata ? [g] : []);
        for (const h of hits) if (h.Metadata) results.push(h.Metadata);
      }
      if (!results.length && Array.isArray(mc.Metadata)) results.push.apply(results, mc.Metadata);
      if (results.length) break;
    }
    if (!results.length) {
      if (lastErr) return sendJSON(res, 502, { message: plexErr(lastErr, 'Plex search failed') });
      return sendJSON(res, 404, { message: 'Not found on Plex' });
    }
    const wantType = isShow ? 'show' : 'movie';
    const yr = Number(body.year) || 0;
    const typed = results.filter(m => !m.type || m.type === wantType);
    const pool = typed.length ? typed : results;
    const hit = (yr && pool.find(m => Number(m.year) === yr)) || pool[0];
    key = plexActionKey(hit);
    if (!key) return sendJSON(res, 404, { message: 'Not found on Plex' });
  }
  const act = add ? 'addToWatchlist' : 'removeFromWatchlist';
  const r = await plexJson(PLEX_DISCOVER + '/actions/' + act + '?ratingKey=' + encodeURIComponent(key), px.token, 'PUT');
  if (!r.ok) return sendJSON(res, 502, { message: plexErr(r, 'Plex rejected the request') });
  sendJSON(res, 200, { ok: true, ratingKey: key, watchlisted: add });
}
// Map a Plex.tv account to its local account ID on the server (owner is normally 1).
async function plexServerAccountId (base, token, px) {
  if (px && px.accountId != null) return px.accountId;
  const names = [String((px && px.username) || '').toLowerCase()].filter(Boolean);
  for (const tok of [token, readConfig().plex.token].filter(Boolean)) {
    const r = await plexJson(base + '/accounts', tok);
    if (!r.ok) continue;
    const accounts = (((r.data || {}).MediaContainer || {}).Account) || [];
    let hit = accounts.find(a => names.includes(String(a.name || '').toLowerCase()));
    if (!hit && px && px.id) hit = accounts.find(a => String(a.id) === String(px.id));
    if (hit) return Number(hit.id);
  }
  return null;
}
async function plexHistory (username, limit, res) {
  const px = getUserPlex(username);
  if (!px || !px.token) return sendJSON(res, 400, { message: 'Not signed in to Plex' });
  const cfg = readConfig().plex;
  if (!cfg.url) return sendJSON(res, 400, { message: 'No Plex server is configured' });
  const base = normUrl(cfg.url);

  // Without an accountID the server returns EVERY user's history (obvious when you're the owner),
  // so resolve this user's account on the server and always scope the query to it.
  let acctId = await plexServerAccountId(base, px.token, px);
  if (acctId != null && px.accountId == null) { px.accountId = acctId; setUserPlex(username, px); }

  const q = '?sort=viewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=' + limit
          + (acctId != null ? '&accountID=' + encodeURIComponent(acctId) : '');
  let r = await plexJson(base + '/status/sessions/history/all' + q, px.token);
  if (!r.ok && cfg.token) r = await plexJson(base + '/status/sessions/history/all' + q, cfg.token);
  if (!r.ok) return sendJSON(res, 502, { message: plexErr(r, 'Couldn’t read history from your Plex server') });
  const items = plexItemsFrom(r.data).map(m => plexCard(m, 'pms'));
  const movies = items.filter(i => i.type === 'movie');
  const eps = items.filter(i => i.type === 'episode');
  const shows = new Set(eps.map(e => e.show).filter(Boolean));
  const stats = {
    total: items.length, movies: movies.length, episodes: eps.length, shows: shows.size,
    firstAt: items.length ? items[items.length - 1].viewedAt : null,
    lastAt: items.length ? items[0].viewedAt : null,
    hours: Math.round(items.reduce((a, i) => a + (i.duration || 0), 0) / 3600000)
  };
  sendJSON(res, 200, { items, stats, scoped: acctId != null, account: (px.username || '') });
}
// Plex artwork can be a server-relative path OR an absolute URL (Discover returns absolute
// URLs on Plex/TMDB CDNs), so handle both — and fall back to the admin token for server art.
const IMG_HOSTS = ['plex.tv', 'plex.direct', 'image.tmdb.org', 'artworks.thetvdb.com', 'thetvdb.com'];
function imgHostAllowed (h) { h = String(h || '').toLowerCase(); return IMG_HOSTS.some(d => h === d || h.endsWith('.' + d)); }
/* Plex Home: an account can hold several profiles — let the user pick which one to use. */
async function plexHomeUsers (token) {
  for (const url of ['https://plex.tv/api/v2/home/users', 'https://plex.tv/api/home/users']) {
    const r = await plexJson(url, token);
    if (!r.ok) continue;
    const d = r.data || {};
    let raw = d.users || d.Users || (d.MediaContainer && d.MediaContainer.User) || [];
    // plex.tv often answers XML here: <home><users><user id uuid title .../></users></home>
    if ((!Array.isArray(raw) || !raw.length) && r.text && r.text.indexOf('<') === 0) raw = xmlAttrs(r.text, 'user');
    const list = (Array.isArray(raw) ? raw : []).map(u => ({
      id: u.id != null ? u.id : u.uuid, uuid: u.uuid || '',
      title: u.title || u.friendlyName || u.username || u.name || 'User',
      username: u.username || '',
      admin: String(u.admin) === '1' || u.admin === true || !!u.homeAdmin,
      restricted: String(u.restricted) === '1' || u.restricted === true,
      protected: String(u.protected) === '1' || u.protected === true,
      thumb: u.thumb || ''
    })).filter(u => u.id != null && u.id !== '');
    if (list.length) return { ok: true, users: list };
  }
  return { ok: false, users: [] };
}
async function plexSwitchHomeUser (token, id, uuid, pin) {
  const q = pin ? ('?pin=' + encodeURIComponent(pin)) : '';
  const ids = [id, uuid].filter(x => x != null && x !== '');
  const urls = [];
  for (const x of ids) {
    urls.push('https://plex.tv/api/home/users/' + encodeURIComponent(x) + '/switch' + q);       // v1 (what plexapi uses)
    urls.push('https://plex.tv/api/v2/home/users/' + encodeURIComponent(x) + '/switch' + q);
  }
  let lastErr = null;
  for (const url of urls) {
    const r = await plexJson(url, token, 'POST');
    if (!r.ok) { if (!lastErr || (r.status && !lastErr.status)) lastErr = r; continue; }
    const d = r.data || {};
    let tok = d.authToken || d.authenticationToken || (d.user && (d.user.authToken || d.user.authenticationToken));
    // XML: <user ... authenticationToken="..."/>
    if (!tok && r.text) {
      const el = xmlAttrs(r.text, 'user')[0] || xmlAttrs(r.text, 'User')[0];
      if (el) tok = el.authenticationToken || el.authToken;
    }
    if (tok) return { ok: true, token: tok };
    lastErr = { status: r.status || 200, message: 'no token in response' };
  }
  return { ok: false, err: lastErr };
}

// Plex artwork paths (thumb/art/poster…) and the photo transcoder. Nothing else.
const PLEX_IMAGE_PATH = /^\/(?:library\/(?:metadata|collections)\/\d+\/(?:thumb|art|banner|poster|clearLogo|theme|composite)(?:\/\d+)?|photo\/:\/transcode|[A-Za-z0-9_\-]+\/[A-Za-z0-9_\-\/.]+\.(?:jpe?g|png|webp|gif))(?:\?.*)?$/;
async function plexImage (username, host, p, res) {
  const px = getUserPlex(username);
  const cfg = readConfig().plex;
  p = String(p || '');
  let target = null;
  const tokens = [];
  if (/^https?:\/\//i.test(p)) {
    let U; try { U = new URL(p); } catch (e) { res.writeHead(400); return res.end(); }
    let pmsHost = ''; try { pmsHost = new URL(normUrl(cfg.url || '')).hostname; } catch (e) {}
    if (!imgHostAllowed(U.hostname) && U.hostname !== pmsHost) { res.writeHead(403); return res.end(); }
    // On the Plex server itself only artwork paths are proxied (never API endpoints).
    if (!imgHostAllowed(U.hostname) && !PLEX_IMAGE_PATH.test(U.pathname + U.search)) { res.writeHead(403); return res.end(); }
    target = U.toString();
    if (px && px.token) tokens.push(px.token);
    if (cfg.token) tokens.push(cfg.token);
  } else {
    if (!p.startsWith('/') || p.indexOf('//') === 0) { res.writeHead(404); return res.end(); }
    if (!PLEX_IMAGE_PATH.test(p)) { res.writeHead(403); return res.end(); }
    const base = host === 'pms' ? normUrl(cfg.url || '') : PLEX_METADATA;
    if (!base) { res.writeHead(404); return res.end(); }
    target = base + p;
    if (px && px.token) tokens.push(px.token);
    if (host === 'pms' && cfg.token) tokens.push(cfg.token);
  }
  if (!tokens.length) { res.writeHead(404); return res.end(); }
  for (const tok of tokens) {
    try {
      const up = await upstream(target, { headers: { 'X-Plex-Token': tok, Accept: 'image/*' } });
      if (up.status < 400) {
        const ct = String(up.headers['content-type'] || 'image/jpeg');
        if (!/^image\//i.test(ct)) continue;   // artwork only — never relay Plex API data
        res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'private, max-age=86400' });
        return res.end(up.body);
      }
    } catch (e) { /* try the next token */ }
  }
  res.writeHead(404); res.end();
}
function wmode (m) { return m === 'proxy' ? 'proxy' : (m === 'embed' ? 'embed' : 'redirect'); }   // 'direct'/legacy/unknown -> redirect

/* ---------- helpers ---------- */
function readBody (req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > 5e6) req.destroy(); });
    req.on('end', () => resolve(d));
    req.on('error', reject);
  });
}

// Make an upstream HTTP(S) request, return { status, headers, body(Buffer) }.
function upstream (targetUrl, { method = 'GET', headers = {}, body = null, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(targetUrl); } catch (e) { return reject(new Error('Invalid URL: ' + targetUrl)); }
    const lib = u.protocol === 'https:' ? https : http;
    const opts = {
      method,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      headers,
      timeout
    };
    const r = lib.request(opts, resp => {
      const chunks = [];
      resp.on('data', c => chunks.push(c));
      resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', err => reject(err));
    r.on('timeout', () => r.destroy(new Error('Timed out after ' + Math.round(timeout / 1000) + 's')));
    if (body) r.write(body);
    r.end();
  });
}

/* ---------- compressed responses ----------
   JSON, HTML, JS and CSS are sent Brotli- or gzip-compressed when the browser accepts it
   (typically 5–10x smaller). Compression runs on the thread pool, not the request path.
   Media, HLS segments and the live event stream are never compressed. */
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest\+json|xml)|image\/svg\+xml)/i;
function pickEncoding (req) {
  const ae = String((req && req.headers && req.headers['accept-encoding']) || '');
  if (/\bbr\b/i.test(ae)) return 'br';
  if (/\bgzip\b/i.test(ae)) return 'gzip';
  return '';
}
function compressBuf (buf, enc, cb) {
  if (enc === 'br') zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, cb);
  else zlib.gzip(buf, { level: 6 }, cb);
}
function sendBody (res, status, headers, buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(String(buf == null ? '' : buf));
  const req = res.req;
  const enc = (buf.length >= 1024 && status !== 204 && status !== 304 && !(req && req.method === 'HEAD') && COMPRESSIBLE.test(String(headers['Content-Type'] || ''))) ? pickEncoding(req) : '';
  if (COMPRESSIBLE.test(String(headers['Content-Type'] || ''))) headers['Vary'] = 'Accept-Encoding';
  if (!enc) { headers['Content-Length'] = buf.length; res.writeHead(status, headers); return res.end(buf); }
  compressBuf(buf, enc, (err, out) => {
    if (res.headersSent || res.destroyed) return;
    if (err) { headers['Content-Length'] = buf.length; res.writeHead(status, headers); return res.end(buf); }
    headers['Content-Encoding'] = enc; headers['Content-Length'] = out.length;
    res.writeHead(status, headers); res.end(out);
  });
}
function sendJSON (res, status, obj) {
  return sendBody(res, status, { 'Content-Type': 'application/json' }, Buffer.from(JSON.stringify(obj)));
}

/* ---------- short-lived shared cache ----------
   memo(key, ttl, fn): every caller within `ttl` ms gets the same result, and concurrent
   callers share one in-flight request, so N open dashboards cost one upstream call.
   Failed results are not kept. */
const _memo = new Map();   // key -> { at, value, pending }
function memo (key, ttlMs, fn) {
  const now = Date.now(), hit = _memo.get(key);
  if (hit && hit.pending) return hit.pending;
  if (hit && now - hit.at < ttlMs) return Promise.resolve(hit.value);
  const pending = Promise.resolve().then(fn).then(value => {
    if (value && value.ok === false) _memo.delete(key);
    else _memo.set(key, { at: Date.now(), value, pending: null });
    return value;
  }, err => { _memo.delete(key); throw err; });
  _memo.set(key, { at: hit ? hit.at : 0, value: hit ? hit.value : undefined, pending });
  if (_memo.size > 500) for (const [k, v] of _memo) if (!v.pending && now - v.at > 600000) _memo.delete(k);
  return pending;
}
function memoClear (prefix) { for (const k of _memo.keys()) if (k.startsWith(prefix)) _memo.delete(k); }

/* ---------- realtime events / SSE / arr webhooks ---------- */
const realtimeClients = new Set();
const realtimeEvents = [];
let realtimeSeq = 0;
function ensureWebhookToken () {
  const cfg = readConfig();
  cfg.realtime = Object.assign({}, DEFAULT_CONFIG.realtime, cfg.realtime || {});
  if (/^[a-f0-9]{24,}$/i.test(String(cfg.realtime.webhookToken || ''))) return cfg.realtime.webhookToken;
  cfg.realtime.webhookToken = crypto.randomBytes(18).toString('hex');
  writeConfig(cfg);
  return cfg.realtime.webhookToken;
}
function secureEqual (a, b) {
  const A = Buffer.from(String(a || '')), B = Buffer.from(String(b || ''));
  return A.length === B.length && A.length > 0 && crypto.timingSafeEqual(A, B);
}
function realtimePush (kind, data) {
  const ev = { id: ++realtimeSeq, ts: Date.now(), kind: String(kind || 'event'), data: data || {} };
  if (ev.kind !== 'snapshot') {
    realtimeEvents.unshift(ev);
    if (realtimeEvents.length > 120) realtimeEvents.length = 120;
  }
  const msg = 'id: ' + ev.id + '\nevent: mediarr\ndata: ' + JSON.stringify(ev) + '\n\n';
  for (const client of [...realtimeClients]) {
    try { client.res.write(msg); } catch (_) { realtimeClients.delete(client); }
  }
  return ev;
}
function realtimeSnapshot () {
  let cache = {};
  try { cache = readLibCache(); } catch (_) {}
  let transcodes = [];
  try { transcodes = mediarrTranscodeSessions(); } catch (_) {}
  const one = svc => {
    const c = cache[svc] || {};
    return { count: Number(c.count) || (Array.isArray(c.items) ? c.items.length : 0), ts: c.ts || null, ageSeconds: c.ts ? Math.max(0, Math.round((Date.now() - c.ts) / 1000)) : null };
  };
  return {
    now: Date.now(),
    clients: realtimeClients.size,
    services: healthState && healthState.services ? healthState.services : {},
    libraries: { radarr: one('radarr'), sonarr: one('sonarr'), lidarr: one('lidarr') },
    transcodes: transcodes.slice(0, 20),
    recent: realtimeEvents.slice(0, 30)
  };
}
function openRealtimeStream (req, res, user) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  const client = { res, username: user.username, joined: Date.now() };
  realtimeClients.add(client);
  res.write('retry: 3000\n');
  res.write('event: snapshot\ndata: ' + JSON.stringify(realtimeSnapshot()) + '\n\n');
  realtimePush('sse.connected', { user: user.username, clients: realtimeClients.size });
  const heartbeat = setInterval(() => {
    try { res.write(': heartbeat ' + Date.now() + '\n\n'); } catch (_) {}
  }, 20000);
  if (heartbeat.unref) heartbeat.unref();
  const close = () => {
    clearInterval(heartbeat);
    const existed = realtimeClients.delete(client);
    if (existed) realtimePush('sse.disconnected', { user: user.username, clients: realtimeClients.size });
  };
  req.on('close', close);
  res.on('close', close);
}
function requestBaseUrl (req) {
  const proto = String(req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || ('localhost:' + PORT)).split(',')[0].trim();
  return proto + '://' + host;
}
function webhookInfo (req) {
  const token = ensureWebhookToken();
  const base = requestBaseUrl(req);
  return {
    token,
    radarrUrl: base + '/api/webhooks/radarr?token=' + encodeURIComponent(token),
    sonarrUrl: base + '/api/webhooks/sonarr?token=' + encodeURIComponent(token),
    lidarrUrl: base + '/api/webhooks/lidarr?token=' + encodeURIComponent(token)
  };
}
function setupWizardNeeded () {
  const c = readConfig();
  if (c.realtime && c.realtime.setupComplete) return false;
  return !(c.radarr.url || c.sonarr.url || c.lidarr.url || c.tmdb.apiKey || c.plex.url || c.sab.url || c.webdav.url || c.webdav.localPath);
}
function priorAddForDownload (svc, title) {
  const wanted = normTitle(title);
  if (!wanted) return null;
  try {
    return (readAdds().adds || []).find(a =>
      String(a.service || '') === svc && normTitle(a.title) === wanted
    ) || null;
  } catch (_) { return null; }
}
function arrDownloadLabel (svc, body, item) {
  const base = String((item && item.title) || '').trim();
  if (svc === 'lidarr') {
    const albums = [].concat(body.album ? [body.album] : [], Array.isArray(body.albums) ? body.albums : []).map(a => a && a.title).filter(Boolean);
    return base + (albums.length ? ' — ' + Array.from(new Set(albums)).slice(0, 3).join(', ') : '');
  }
  if (svc !== 'sonarr') return base || 'Movie';
  const eps = [];
  if (body.episode) eps.push(body.episode);
  if (Array.isArray(body.episodes)) eps.push(...body.episodes);
  const seen = new Set(), labels = [];
  for (const e of eps) {
    if (!e) continue;
    const sn = Number(e.seasonNumber), en = Number(e.episodeNumber);
    const code = Number.isFinite(sn) && Number.isFinite(en)
      ? 'S' + String(sn).padStart(2, '0') + 'E' + String(en).padStart(2, '0') : '';
    const label = [code, e.title || ''].filter(Boolean).join(' ');
    if (label && !seen.has(label)) { seen.add(label); labels.push(label); }
  }
  return base + (labels.length ? ' — ' + labels.slice(0, 4).join(', ') + (labels.length > 4 ? ' +' + (labels.length - 4) : '') : '');
}
function notifyArrDownload (svc, eventType, body, item) {
  // Radarr/Sonarr Connect send Download after a completed import. Ignore Grab,
  // Rename and test events so "downloaded" means a file actually reached the library.
  if (!/download|import/i.test(String(eventType || ''))) return;
  const libraryTitle = String((item && item.title) || '').trim();
  if (!libraryTitle) return;
  const label = arrDownloadLabel(svc, body, item) || libraryTitle;
  const prior = priorAddForDownload(svc, libraryTitle);
  const upgraded = !!body.isUpgrade;
  const fi = notifyFileInfo(svc, body);
  const eps = [].concat(body.episode ? [body.episode] : [], Array.isArray(body.episodes) ? body.episodes : []);
  const media = { svc, item: svc === 'lidarr' ? Object.assign({}, body.artist || {}, item || {}) : (item || {}), episodes: eps,
    album: svc === 'lidarr' ? (body.album || (Array.isArray(body.albums) && body.albums.length === 1 ? body.albums[0] : null)) : null,
    quality: fi.quality, size: fi.size };
  if (prior) {
    const who = prior.username === 'Netflix' ? ' from Netflix’s release list' : prior.username && prior.username !== 'RSS' ? (' by ' + prior.username) : (prior.username === 'RSS' ? ' from RSS automation' : '');
    notify('pastDownloaded', '⬇ ' + label,
      (upgraded ? 'Upgrade downloaded for a previously added ' : 'Downloaded a previously added ') +
      (svc === 'radarr' ? 'movie' : svc === 'lidarr' ? 'music item' : 'TV item') + who + '.', 'good', media);
  } else {
    notify('downloaded', '⬇ ' + label,
      (upgraded ? 'Upgrade downloaded and imported into ' : 'Downloaded and imported into ') +
      ARR_META[svc].label + '.', 'good', media);
  }
}
async function handleArrWebhook (svc, req, res, urlObj) {
  const supplied = urlObj.searchParams.get('token') || req.headers['x-mediarr-webhook-token'] || '';
  const expected = ensureWebhookToken();
  if (!secureEqual(supplied, expected)) return sendJSON(res, 401, { ok: false, message: 'Invalid webhook token' });
  let body = {};
  try { body = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
  const eventType = String(body.eventType || body.eventtype || body.type || 'Unknown');
  let item, title;
  if (svc === 'lidarr') {
    // Lidarr Connect: { eventType, artist:{id,name,…}, album:{title} | albums:[…] }
    const a = body.artist || null, alb = body.album || (Array.isArray(body.albums) && body.albums[0]) || null;
    item = a ? { id: a.id, title: String(a.name || a.artistName || '') } : null;
    title = [a && (a.name || a.artistName), alb && alb.title].filter(Boolean).join(' — ').slice(0, 200);
  } else {
    item = svc === 'sonarr' ? (body.series || null) : (body.movie || null);
    title = String((item && item.title) || (body.episode && body.episode.title) || '').slice(0, 200);
  }
  if (item && item.id && svc !== 'lidarr') {
    try { upsertLibCacheItem(svc, item); } catch (_) {}
  }
  invalidateLive(svc);
  if (!/^test$/i.test(eventType)) scheduleLibraryReconcile(svc, 250);
  try { notifyArrDownload(svc, eventType, body, item); } catch (_) {}
  // New or upgraded music from Lidarr: pick it up in the music player shortly after the import settles.
  if (svc === 'lidarr' && /download|import|upgrade|rename|retag|delete/i.test(eventType)) musicLib.scheduleScan(90000, 'lidarr');
  realtimePush('arr.webhook', {
    service: svc, eventType, title,
    itemId: item && item.id ? item.id : null,
    downloaded: /download|import/i.test(eventType),
    upgrade: !!body.isUpgrade,
    source: 'webhook'
  });
  return sendJSON(res, 200, { ok: true, service: svc, eventType, receivedAt: Date.now() });
}

const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon' };
/* Static files are cached in memory with an ETag and their compressed forms, and
   revalidated on every load ("no-cache") instead of re-downloaded ("no-store").
   After an update the file — and so the ETag — changes, so browsers still pick up
   new releases immediately; between releases a reload costs a 304 instead of ~600KB. */
const _staticCache = new Map();   // full path -> { mtimeMs, size, raw, etag, gzip, br }
function staticEntry (full) {
  const st = fs.statSync(full);
  let e = _staticCache.get(full);
  if (!e || e.mtimeMs !== st.mtimeMs || e.size !== st.size) {
    let raw = fs.readFileSync(full);
    // Stamp the release onto MEDIARR's own scripts (/v200.js → /v200.js?v=2.7.0) so a
    // browser, proxy or CDN holding an old copy must fetch the new one after an update.
    if (full.endsWith('.html')) raw = Buffer.from(raw.toString('utf8').replace(/(<script\s+src="\/(?:v\d{3}|nav|appearance|player|playback|monitor|vlinks|health|plexcare|history|arrcare|guard|indexers|speedtest|snow)\.js)(")/g, '$1?v=' + encodeURIComponent(APP_VERSION) + '$2'));
    e = { mtimeMs: st.mtimeMs, size: st.size, raw, etag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 20) + '"', gzip: null, br: null };
    _staticCache.set(full, e);
  }
  return e;
}
function sendStaticEntry (res, e, ctype, cacheControl) {
  const req = res.req;
  const headers = { 'Content-Type': ctype, 'ETag': e.etag, 'Cache-Control': cacheControl };
  if (COMPRESSIBLE.test(ctype)) headers['Vary'] = 'Accept-Encoding';
  const inm = String((req && req.headers['if-none-match']) || '');
  if (inm && inm.split(',').map(x => x.trim().replace(/^W\//, '')).includes(e.etag)) { res.writeHead(304, headers); return res.end(); }
  const enc = (e.raw.length >= 1024 && COMPRESSIBLE.test(ctype) && !(req && req.method === 'HEAD')) ? pickEncoding(req) : '';
  const finish = body => {
    if (res.headersSent || res.destroyed) return;
    if (body !== e.raw) headers['Content-Encoding'] = enc;
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers); res.end(req && req.method === 'HEAD' ? undefined : body);
  };
  if (!enc) return finish(e.raw);
  if (e[enc]) return finish(e[enc]);
  compressBuf(e.raw, enc, (err, out) => { if (!err) e[enc] = out; finish(err ? e.raw : out); });
}
function serveStatic (res, file) {
  const full = path.join(PUBLIC_DIR, file);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  let e; try { e = staticEntry(full); } catch (err) { res.writeHead(404); return res.end('Not found'); }
  const ext = path.extname(full);
  // App HTML/JS change between releases, so they are always revalidated (cheap 304s).
  const revalidate = ext === '.html' || ext === '.js' || file === 'manifest.webmanifest' || file === 'sw.js';
  return sendStaticEntry(res, e, MIME[ext] || 'application/octet-stream', revalidate ? 'no-cache' : 'public, max-age=86400');
}

// Serve a vendored asset (Bootstrap). If it's already cached in /public, serve that (works fully
// offline). Otherwise fetch it once from the CDN, cache it to /public for next time, and serve it.
// hls.js is only needed when a video plays; Bootstrap is needed to draw the mobile page.
const VENDOR_OPTIONAL = new Set(['hls.min.js']);
const _vendorFail = new Map();   // name -> { at, message }: don't make every page load wait on a CDN that just failed
function vendorUnavailable (res, name, message) {
  if (VENDOR_OPTIONAL.has(name)) {
    // An empty script keeps the page quiet; the player falls back to the browser's own HLS support.
    return sendBody(res, 200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' },
      Buffer.from('/* MEDIARR: ' + name + ' could not be downloaded (' + String(message).replace(/\*\//g, '') + '). It is retried later; you can also place the file in /public. */\n'));
  }
  res.writeHead(502, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
  return res.end('Could not load ' + name + ': ' + message + '. The mobile UI needs internet on first load to cache Bootstrap, or you can drop the file into /public manually.');
}
async function serveVendor (res, name, url) {
  const cachePath = path.join(PUBLIC_DIR, name);
  const ctype = name.endsWith('.css') ? 'text/css' : 'text/javascript';
  try {
    if (fs.existsSync(cachePath)) return sendStaticEntry(res, staticEntry(cachePath), ctype, 'public, max-age=86400');
  } catch (e) {}
  const failed = _vendorFail.get(name);
  if (failed && Date.now() - failed.at < 10 * 60 * 1000) return vendorUnavailable(res, name, failed.message);
  try {
    let up = await upstream(url, { headers: { 'Accept': '*/*', 'User-Agent': 'mediarr' }, timeout: 8000 });
    let hops = 0;
    while (up.status >= 300 && up.status < 400 && up.headers.location && hops++ < 3) {
      up = await upstream(up.headers.location, { headers: { 'Accept': '*/*', 'User-Agent': 'mediarr' }, timeout: 8000 });
    }
    if (up.status !== 200) throw new Error('CDN returned HTTP ' + up.status);
    try { fs.writeFileSync(cachePath, up.body); } catch (e) {}   // cache for offline next time
    _vendorFail.delete(name);
    return sendBody(res, 200, { 'Content-Type': ctype, 'Cache-Control': 'public, max-age=86400' }, up.body);
  } catch (e) {
    _vendorFail.set(name, { at: Date.now(), message: e.message });
    return vendorUnavailable(res, name, e.message);
  }
}
// Cached like the config: currentUser() runs on every authenticated request.
let _usrCache = null, _usrMtime = 0;
function readUsers () {
  try {
    const st = fs.statSync(USERS_PATH);
    if (_usrCache && st.mtimeMs === _usrMtime) return _usrCache;
    const d = JSON.parse(fs.readFileSync(USERS_PATH, 'utf8'));
    _usrMtime = st.mtimeMs;
    return (_usrCache = d);
  } catch (e) { return { users: [] }; }
}
function writeUsers (u) { fs.writeFileSync(USERS_PATH, JSON.stringify(u, null, 2)); _usrCache = null; _usrMtime = 0; try { backupOnChange('users'); } catch (e) {} }
/* ---------- error log ----------
   Somewhere to record the things that used to fail silently, so problems are visible
   in the admin panel instead of needing a hunt. */
// Stored in mediarr.db (last 2,000 distinct errors; repeats within 5 minutes are collapsed).
function logError (where, message, detail) {
  const msg = String(message == null ? '' : (message.message || message)).slice(0, 400);
  const w = String(where).slice(0, 80);
  const d = detail ? String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : '';
  let r;
  try { r = store.errors.log(w, msg, d); } catch (e) { console.error('[' + w + '] ' + msg); return; }
  if (r.collapsed) return;
  if (!/^notify:|^login$/.test(where)) { try { notify('errors', '⚠ ' + where, msg, 'bad'); } catch (e) {} }
}
process.on('uncaughtException', e => { try { logError('uncaught', e && e.message, e && e.stack); } catch (_) {} });
process.on('unhandledRejection', e => { try { logError('unhandled-promise', e && (e.message || e), e && e.stack); } catch (_) {} });

/* ---------- login rate limiting ----------
   The server is reachable from the internet, so failed passwords are throttled per
   IP and per username, with a lockout that grows as attempts continue. */
const loginFails = new Map();          // key -> { count, first, until }
const LOGIN_MAX = 5;                   // failures before the first lockout
const LOGIN_WINDOW = 15 * 60000;       // failures older than this are forgotten
function loginKeys (ip, username) { return ['ip:' + ip, 'user:' + String(username || '').toLowerCase()]; }
function loginBlocked (ip, username) {
  const now = Date.now();
  for (const k of loginKeys(ip, username)) {
    const r = loginFails.get(k);
    if (r && r.until > now) return Math.ceil((r.until - now) / 1000);
  }
  return 0;
}
function loginFailed (ip, username) {
  const now = Date.now();
  let lock = 0;
  for (const k of loginKeys(ip, username)) {
    const r = loginFails.get(k) || { count: 0, first: now, until: 0 };
    if (now - r.first > LOGIN_WINDOW && r.until < now) { r.count = 0; r.first = now; }
    r.count++;
    if (r.count >= LOGIN_MAX) {
      // 1 min, 5, 15, 30, then 60 minutes
      const steps = [60, 300, 900, 1800, 3600];
      const idx = Math.min(steps.length - 1, r.count - LOGIN_MAX);
      r.until = now + steps[idx] * 1000;
      lock = Math.max(lock, steps[idx]);
    }
    loginFails.set(k, r);
  }
  if (loginFails.size > 5000) { for (const [k, r] of loginFails) if (r.until < now && now - r.first > LOGIN_WINDOW) loginFails.delete(k); }
  return lock;
}
function loginSucceeded (ip, username) { for (const k of loginKeys(ip, username)) loginFails.delete(k); }

/* Public registration is intentionally conservative: at most five new accounts per IP per hour.
   Plex PIN creation has a separate short-window throttle and each PIN is bound to a random nonce. */
const registrationHits = new Map();
const plexAuthStarts = new Map();
const captchaStarts = new Map();
const captchaChallenges = new Map();
const publicPlexPins = new Map();
const CAPTCHA_TTL = 5 * 60000;
const CAPTCHA_DIGITS = '23456789';
const CAPTCHA_SEGMENTS = {
  '2': ['a','b','g','e','d'], '3': ['a','b','g','c','d'],
  '4': ['f','g','b','c'],     '5': ['a','f','g','c','d'],
  '6': ['a','f','g','e','c','d'], '7': ['a','b','c'],
  '8': ['a','b','c','d','e','f','g'], '9': ['a','b','c','d','f','g']
};
const CAPTCHA_SEG_PATHS = {
  a:'M8 4 L32 4 L35 7 L32 10 L8 10 L5 7 Z',
  b:'M34 9 L37 12 L37 29 L34 32 L31 29 L31 12 Z',
  c:'M34 34 L37 37 L37 54 L34 57 L31 54 L31 37 Z',
  d:'M8 56 L32 56 L35 59 L32 62 L8 62 L5 59 Z',
  e:'M4 34 L7 37 L7 54 L4 57 L1 54 L1 37 Z',
  f:'M4 9 L7 12 L7 29 L4 32 L1 29 L1 12 Z',
  g:'M8 30 L32 30 L35 33 L32 36 L8 36 L5 33 Z'
};
function rateWindow (map, key, windowMs, max) {
  const now = Date.now(), cur = (map.get(key) || []).filter(t => now - t < windowMs);
  map.set(key, cur);
  if (cur.length < max) return 0;
  return Math.max(1, Math.ceil((windowMs - (now - cur[0])) / 1000));
}
function rateRecord (map, key, windowMs) {
  const now = Date.now(), cur = (map.get(key) || []).filter(t => now - t < windowMs);
  cur.push(now); map.set(key, cur);
  if (map.size > 5000) for (const [k,v] of map) if (!v.length || now - v[v.length - 1] > windowMs) map.delete(k);
}
function registrationWait (ip) { return rateWindow(registrationHits, 'ip:' + ip, 60 * 60000, 5); }
function registrationRecord (ip) { rateRecord(registrationHits, 'ip:' + ip, 60 * 60000); }
function plexAuthWait (ip) { return rateWindow(plexAuthStarts, 'ip:' + ip, 15 * 60000, 12); }
function plexAuthRecord (ip) { rateRecord(plexAuthStarts, 'ip:' + ip, 15 * 60000); }
function captchaWait (ip) { return rateWindow(captchaStarts, 'ip:' + ip, 15 * 60000, 30); }
function captchaRecord (ip) { rateRecord(captchaStarts, 'ip:' + ip, 15 * 60000); }
function pruneCaptchas () {
  const cut = Date.now() - CAPTCHA_TTL;
  for (const [id,v] of captchaChallenges) if (!v || v.createdAt < cut) captchaChallenges.delete(id);
  if (captchaChallenges.size > 2000) {
    const old = Array.from(captchaChallenges.entries()).sort((a,b)=>(a[1].createdAt||0)-(b[1].createdAt||0));
    for (let i=0;i<old.length-1500;i++) captchaChallenges.delete(old[i][0]);
  }
}
function captchaHash (id, answer) {
  return crypto.createHash('sha256').update(String(id) + ':' + String(answer || '').trim()).digest();
}
function captchaSvg (answer) {
  const W=300,H=92, parts=[
    '<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'">',
    '<rect width="100%" height="100%" rx="12" fill="#111827"/>'
  ];
  for (let i=0;i<18;i++) {
    const x1=crypto.randomInt(0,W),y1=crypto.randomInt(0,H),x2=crypto.randomInt(0,W),y2=crypto.randomInt(0,H);
    const op=(0.08+crypto.randomInt(0,18)/100).toFixed(2);
    parts.push('<path d="M'+x1+' '+y1+' L'+x2+' '+y2+'" stroke="#9ca3af" stroke-opacity="'+op+'" stroke-width="'+crypto.randomInt(1,3)+'"/>');
  }
  for (let i=0;i<answer.length;i++) {
    const digit=answer[i], x=20+i*54+crypto.randomInt(-3,4), y=12+crypto.randomInt(-3,4), rot=crypto.randomInt(-9,10);
    const segs=CAPTCHA_SEGMENTS[digit]||[];
    parts.push('<g transform="translate('+x+' '+y+') rotate('+rot+' 19 33)" fill="#e5e7eb">');
    for (const s of segs) parts.push('<path d="'+CAPTCHA_SEG_PATHS[s]+'"/>');
    parts.push('</g>');
  }
  for (let i=0;i<16;i++) {
    parts.push('<circle cx="'+crypto.randomInt(4,W-4)+'" cy="'+crypto.randomInt(4,H-4)+'" r="'+crypto.randomInt(1,4)+'" fill="#f59e0b" fill-opacity="'+(0.12+crypto.randomInt(0,20)/100).toFixed(2)+'"/>');
  }
  parts.push('</svg>');
  return 'data:image/svg+xml;base64,' + Buffer.from(parts.join('')).toString('base64');
}
function createCaptcha (ip) {
  pruneCaptchas();
  let answer=''; for (let i=0;i<5;i++) answer += CAPTCHA_DIGITS[crypto.randomInt(0,CAPTCHA_DIGITS.length)];
  const id=crypto.randomBytes(18).toString('hex');
  captchaChallenges.set(id,{ hash: captchaHash(id,answer), ip:String(ip||''), createdAt:Date.now() });
  captchaRecord(ip);
  return { id, image: captchaSvg(answer), expiresIn: Math.floor(CAPTCHA_TTL/1000) };
}
function verifyCaptcha (ip, id, answer) {
  pruneCaptchas();
  id=String(id||''); const c=captchaChallenges.get(id);
  if (!c) return false;
  captchaChallenges.delete(id); // every attempt is one-time, successful or not
  if (c.ip !== String(ip||'') || Date.now()-c.createdAt > CAPTCHA_TTL) return false;
  const got=captchaHash(id,String(answer||'').replace(/\s+/g,''));
  return got.length===c.hash.length && crypto.timingSafeEqual(got,c.hash);
}
function prunePublicPlexPins () {
  const cut = Date.now() - 10 * 60000;
  for (const [id,v] of publicPlexPins) if (!v || v.createdAt < cut) publicPlexPins.delete(id);
}

function loginLockouts () {
  const now = Date.now(), out = [];
  for (const [k, r] of loginFails) {
    if (r.until <= now && r.count < LOGIN_MAX) continue;
    out.push({ key: k, attempts: r.count, lockedForSeconds: r.until > now ? Math.ceil((r.until - now) / 1000) : 0, since: r.first });
  }
  return out.sort((a, b) => b.attempts - a.attempts).slice(0, 50);
}

/* ---------- SABnzbd (read-only queue + history for every signed-in user) ---------- */
async function sabCall (mode, extra, override) {
  const cfg = override || readConfig().sab;
  if (!cfg.url || !cfg.apiKey) return { ok: false, message: 'SABnzbd is not configured' };
  const base = normUrl(cfg.url);
  const qs = '/api?mode=' + encodeURIComponent(mode) + '&output=json&apikey=' + encodeURIComponent(cfg.apiKey) + (extra || '');
  try {
    const up = await upstream(base + qs, { headers: { Accept: 'application/json' }, timeout: 20000 });
    if (up.status === 401 || up.status === 403) return { ok: false, message: 'SABnzbd rejected the API key' };
    if (up.status >= 400) return { ok: false, message: 'SABnzbd returned HTTP ' + up.status };
    let d = null;
    try { d = JSON.parse(up.body.toString('utf8')); } catch (e) { return { ok: false, message: 'SABnzbd did not return JSON — check the URL' }; }
    if (d && d.status === false && d.error) return { ok: false, message: String(d.error) };
    return { ok: true, data: d };
  } catch (e) {
    const m = String(e.message || e);
    if (/ECONNREFUSED/.test(m)) return { ok: false, message: 'Connection refused — is SABnzbd running at that address?' };
    if (/ENOTFOUND|EAI_AGAIN/.test(m)) return { ok: false, message: 'Host not found — check the URL' };
    if (/timed out|ETIMEDOUT/i.test(m)) return { ok: false, message: 'Timed out reaching SABnzbd' };
    return { ok: false, message: m };
  }
}
// Trim SABnzbd's payload down to what the UI shows — and never echo the API key back.
function sabSlim (q, h) {
  const out = { configured: true, paused: false, speed: '0 B/s', speedBps: 0, sizeLeft: '', timeLeft: '', diskFreeGB: null, queue: [], history: [], historyTotal: 0 };
  if (q && q.queue) {
    const Q = q.queue;
    out.paused = !!Q.paused;
    out.speedBps = Number(Q.kbpersec) ? Math.round(Number(Q.kbpersec) * 1024) : 0;
    out.speed = Q.speed ? String(Q.speed) + 'B/s' : '0 B/s';
    out.sizeLeft = Q.sizeleft || '';
    out.timeLeft = Q.timeleft || '';
    out.diskFreeGB = Q.diskspace1 != null ? Number(Q.diskspace1) : null;
    out.queue = (Q.slots || []).slice(0, 100).map(x => ({
      id: x.nzo_id, name: x.filename || x.nzbname || '',
      status: x.status || '', percent: Number(x.percentage) || 0,
      sizeMB: Number(x.mb) || 0, leftMB: Number(x.mbleft) || 0,
      timeLeft: x.timeleft || '', category: x.cat || '',
      priority: x.priority || '', eta: x.eta || '', avgAge: x.avg_age || '',
      index: Number.isFinite(Number(x.index)) ? Number(x.index) : null
    }));
  }
  if (h && h.history) {
    out.history = (h.history.slots || []).slice(0, 100).map(x => ({
      id: x.nzo_id, name: x.name || '', status: x.status || '',
      sizeBytes: Number(x.bytes) || 0, completed: Number(x.completed) || 0,
      category: x.category || '', downloadTimeSec: Number(x.download_time) || 0,
      failMessage: x.fail_message || ''
    }));
    out.historyTotal = Number(h.history.noofslots) || out.history.length;
  }
  return out;
}

function arrQueueActivitySlim (svc, raw) {
  const records = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.records) ? raw.records : []);
  return records.slice(0, 150).map(x => {
    const total = Math.max(0, Number(x.size) || 0);
    const left = Math.max(0, Number(x.sizeleft != null ? x.sizeleft : x.sizeLeft) || 0);
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round(((total - left) / total) * 1000) / 10)) : 0;
    const series = x.series && x.series.title ? String(x.series.title) : '';
    const movie = x.movie && x.movie.title ? String(x.movie.title) : '';
    const artist = x.artist && x.artist.artistName ? String(x.artist.artistName) : '';
    const album = x.album && x.album.title ? String(x.album.title) : '';
    const ep = x.episode || (Array.isArray(x.episodes) && x.episodes[0]) || null;
    const se = ep && ep.seasonNumber != null && ep.episodeNumber != null
      ? 'S' + String(ep.seasonNumber).padStart(2, '0') + 'E' + String(ep.episodeNumber).padStart(2, '0') : '';
    const epTitle = ep && ep.title ? String(ep.title) : '';
    const fallback = svc === 'sonarr'
      ? [series, [se, epTitle].filter(Boolean).join(' ')].filter(Boolean).join(' — ')
      : svc === 'lidarr' ? [artist, album].filter(Boolean).join(' — ') : movie;
    const statusMessages = [];
    for (const group of (Array.isArray(x.statusMessages) ? x.statusMessages : [])) {
      const head = group && group.title ? String(group.title) : '';
      const msgs = group && Array.isArray(group.messages) ? group.messages.map(String) : [];
      const joined = [head, msgs.join(' • ')].filter(Boolean).join(': ');
      if (joined) statusMessages.push(joined);
    }
    return {
      id: x.id != null ? x.id : '',
      downloadId: x.downloadId || '',
      source: svc,
      title: String(x.title || fallback || 'Download').slice(0, 300),
      status: String(x.status || '').slice(0, 80),
      trackedState: String(x.trackedDownloadState || '').slice(0, 80),
      trackedStatus: String(x.trackedDownloadStatus || '').slice(0, 80),
      protocol: String(x.protocol || '').slice(0, 40),
      downloadClient: String(x.downloadClient || '').slice(0, 100),
      sizeBytes: total,
      leftBytes: left,
      percent: pct,
      timeLeft: x.timeleft || x.timeLeft || '',
      estimatedCompletionTime: x.estimatedCompletionTime || '',
      messages: statusMessages.slice(0, 6)
    };
  });
}
async function arrQueueActivity (svc) {
  const cfg = readConfig()[svc] || {};
  if (!cfg.url || !cfg.apiKey) return { configured: false, items: [], total: 0, error: '' };
  const sub = svc === 'sonarr'
    ? '/api/v3/queue?page=1&pageSize=150&sortDirection=ascending&sortKey=timeleft&includeUnknownSeriesItems=true&includeSeries=true&includeEpisode=true'
    : svc === 'lidarr'
    ? '/api/v1/queue?page=1&pageSize=150&sortDirection=ascending&sortKey=timeleft&includeUnknownArtistItems=true&includeArtist=true&includeAlbum=true'
    : '/api/v3/queue?page=1&pageSize=150&sortDirection=ascending&sortKey=timeleft&includeUnknownMovieItems=true&includeMovie=true';
  const raw = await arrJson(svc, sub);
  if (!raw) return { configured: true, items: [], total: 0, error: 'Could not read the ' + ARR_META[svc].label + ' activity queue' };
  const items = arrQueueActivitySlim(svc, raw);
  return { configured: true, items, total: Number(raw.totalRecords) || items.length, error: '' };
}
function recentArrDownloadEvents () {
  return realtimeEvents
    .filter(ev => ev && ev.kind === 'arr.webhook' && ev.data && /download|grab|import|rename|file/i.test(String(ev.data.eventType || '')))
    .slice(0, 60)
    .map(ev => ({
      id: ev.id, ts: ev.ts, service: ev.data.service || '', eventType: ev.data.eventType || '',
      title: ev.data.title || '', upgrade: !!ev.data.downloaded
    }));
}
const ACTIVITY_TTL_MS = 2500;
async function downloadActivitySnapshot (me, historyLimit) {
  const cfg = readConfig();
  const sabConfigured = !!(cfg.sab && cfg.sab.url && cfg.sab.apiKey);
  const limit = Math.max(10, Math.min(100, Number(historyLimit) || 60));
  // Every open Activity view polls every 5s; share upstream results for 2.5s so
  // several viewers cost one set of SABnzbd/Radarr/Sonarr calls instead of one each.
  const [q, h, radarr, sonarr, lidarr] = await Promise.all([
    sabConfigured ? memo('activity:sab:queue', ACTIVITY_TTL_MS, () => sabCall('queue')) : Promise.resolve({ ok: false, message: '' }),
    sabConfigured ? memo('activity:sab:history:' + limit, ACTIVITY_TTL_MS, () => sabCall('history', '&limit=' + limit)) : Promise.resolve({ ok: false, message: '' }),
    memo('activity:radarr', ACTIVITY_TTL_MS, () => arrQueueActivity('radarr')),
    memo('activity:sonarr', ACTIVITY_TTL_MS, () => arrQueueActivity('sonarr')),
    memo('activity:lidarr', ACTIVITY_TTL_MS, () => arrQueueActivity('lidarr'))
  ]);
  let sab = { configured: sabConfigured, paused: false, speed: '0 B/s', speedBps: 0, sizeLeft: '', timeLeft: '', diskFreeGB: null, queue: [], history: [], historyTotal: 0 };
  if (sabConfigured) {
    if (!q.ok && !h.ok) sab.error = q.message || h.message || 'Could not read SABnzbd activity';
    else sab = Object.assign(sab, sabSlim(q.ok ? q.data : null, h.ok ? h.data : null));
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const completed24h = sab.history.filter(x => x.completed && x.completed >= nowSec - 86400 && !/fail/i.test(x.status)).length;
  const sabFailures = sab.history.filter(x => /fail/i.test(x.status) && (!x.completed || x.completed >= nowSec - 86400)).length;
  const arrItems = radarr.items.concat(sonarr.items, lidarr.items);
  const arrProblems = arrItems.filter(x => /warning|error|failed/i.test(x.trackedStatus + ' ' + x.trackedState + ' ' + x.status) || x.messages.length).length;
  const sabIds = new Set(sab.queue.map(x => String(x.id || '')).filter(Boolean));
  const arrOutsideSab = arrItems.filter(x => !x.downloadId || !sabIds.has(String(x.downloadId))).length;
  const activeCount = sab.queue.length + arrOutsideSab;
  const myTransfers = activeMediaList(120000)
    .filter(x => x.username === me.username && x.what === 'downloading')
    .map(x => ({ name: path.basename(String(x.path || '')) || 'Browser download', secondsAgo: x.secondsAgo }));
  return {
    serverTime: Date.now(),
    sab, radarr, sonarr, lidarr,
    recent: recentArrDownloadEvents(),
    mediarrTransfers: myTransfers,
    summary: {
      active: activeCount,
      sabActive: sab.queue.length,
      arrTracked: arrItems.length,
      completed24h,
      failures: sabFailures + arrProblems,
      speedBps: sab.speedBps || 0,
      speed: sab.speed || '0 B/s',
      remaining: sab.sizeLeft || '',
      timeLeft: sab.timeLeft || '',
      paused: !!sab.paused,
      diskFreeGB: sab.diskFreeGB
    }
  };
}

/* ---------- configuration backups ----------
   Everything that isn't regenerable gets snapshotted: settings, users, favorites,
   activity, RSS state, blocklist. Caches are deliberately excluded. */
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_FILES = ['config.json', 'users.json', 'favorites.json', 'adds.json', 'kept-movies.json', 'rss.json', 'netflix.json', 'blocked.json', 'autoadd.json', 'watch-progress.json', 'v2-state.json', 'music.json'];
/* Since 2.2 these four live in mediarr.db. Backups still store them under their old
   file names and formats, so 2.2 restores older backups, and older versions can
   still read a 2.2 backup. */
const DB_BACKUP_FILES = new Set(['adds.json', 'blocked.json', 'watch-progress.json', 'v2-state.json', 'music.json']);   // music.json (2.7): playlists and play counts
function exportDbDoc (name) {
  if (name === 'adds.json') return { adds: store.activity.exportAll() };
  if (name === 'blocked.json') return { events: store.blocks.recent() };
  if (name === 'watch-progress.json') return store.watch.exportAll();
  if (name === 'v2-state.json') return Object.assign(store.inbox.exportAll(), { automation: v2State().automation });
  if (name === 'music.json') return store.music.exportAll();
  return null;
}
const BACKUP_VERSION = 1;
let backupTimer = null, backupDebounce = null, lastBackupHash = '';
function ensureBackupDir () { try { fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 }); } catch (e) {} }
function buildBackup (reason) {
  const files = {};
  for (const name of BACKUP_FILES) {
    if (DB_BACKUP_FILES.has(name)) { try { files[name] = exportDbDoc(name); } catch (e) { logError('backup', e.message, name); } continue; }
    try {
      const raw = fs.readFileSync(path.join(DATA_DIR, name), 'utf8');
      files[name] = JSON.parse(raw);
    } catch (e) { /* missing file is fine — it just isn't in this snapshot */ }
  }
  return { app: 'mediarr-config-backup', version: BACKUP_VERSION, createdAt: new Date().toISOString(), reason: reason || 'manual', host: os.hostname(), files };
}
function backupStamp (d) {
  const p2 = n => String(n).padStart(2, '0');
  return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
}
function pruneBackups (keep) {
  try {
    // The one-time pre-2.2 migration backup is kept until an admin deletes it.
    const list = fs.readdirSync(BACKUP_DIR).filter(f => /^mediarr-config-.*\.json$/.test(f) && !/-pre-sqlite-migration\.json$/.test(f)).sort();
    const extra = list.length - Math.max(1, keep || 20);
    for (let i = 0; i < extra; i++) { try { fs.unlinkSync(path.join(BACKUP_DIR, list[i])); } catch (e) {} }
  } catch (e) {}
}
function createBackup (reason) {
  ensureBackupDir();
  const data = buildBackup(reason);
  const body = JSON.stringify(data, null, 2);
  // skip if nothing actually changed since the last snapshot
  const hash = crypto.createHash('sha1').update(JSON.stringify(data.files)).digest('hex');
  if (reason !== 'manual' && hash === lastBackupHash) return { ok: true, skipped: true };
  lastBackupHash = hash;
  const name = 'mediarr-config-' + backupStamp(new Date()) + '-' + reason + '.json';
  try {
    fs.writeFileSync(path.join(BACKUP_DIR, name), body, { mode: 0o600 });
    pruneBackups(readConfig().backup.keep);
    return { ok: true, name, bytes: Buffer.byteLength(body) };
  } catch (e) { logError('backup', e.message, name); return { ok: false, message: e.message }; }
}
// Called after any settings/user write; debounced so a burst of saves makes one snapshot.
function backupOnChange (reason) {
  try {
    if (!readConfig().backup.onChange) return;
  } catch (e) { return; }
  if (backupDebounce) clearTimeout(backupDebounce);
  backupDebounce = setTimeout(() => { createBackup(reason || 'change'); }, 8000);
  if (backupDebounce.unref) backupDebounce.unref();
}
function listBackups () {
  ensureBackupDir();
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter(f => /^mediarr-config-.*\.json$/.test(f))
      .map(f => { const st = fs.statSync(path.join(BACKUP_DIR, f)); return { name: f, bytes: st.size, at: st.mtimeMs }; })
      .sort((a, b) => b.at - a.at);
  } catch (e) { return []; }
}
function scheduleBackups () {
  if (backupTimer) clearTimeout(backupTimer);
  const cfg = readConfig().backup;
  const days = Number(cfg.everyDays) || 0;
  if (days <= 0) return;                    // 0 = scheduled backups off
  const period = days * 86400000;
  const newest = listBackups().find(b => /-(scheduled|manual|change)\.json$/.test(b.name));
  const due = newest ? Math.max(60000, (newest.at + period) - Date.now()) : 60000;
  // setTimeout caps out around 24.8 days, so clamp and re-arm if the period is longer
  const delay = Math.min(due, 2147483000);
  backupTimer = setTimeout(() => {
    if (Date.now() >= (newest ? newest.at + period : 0)) createBackup('scheduled');
    scheduleBackups();
  }, delay);
  if (backupTimer.unref) backupTimer.unref();
}
/* Restore: writes the files back, keeping a safety snapshot of what was there first. */
function restoreBackup (data, opts) {
  if (!data || data.app !== 'mediarr-config-backup' || !data.files) return { ok: false, message: 'That is not a MEDIARR configuration backup' };
  const only = (opts && opts.only) || null;      // e.g. ['config.json']
  const before = createBackup('pre-restore');
  const done = [], failed = [];
  for (const name of BACKUP_FILES) {
    if (!data.files[name]) continue;
    if (only && !only.includes(name)) continue;
    try {
      if (DB_BACKUP_FILES.has(name)) store.restoreLegacyDoc(name, data.files[name]);
      else fs.writeFileSync(path.join(DATA_DIR, name), JSON.stringify(data.files[name], null, 2));
      done.push(name);
    } catch (e) { failed.push(name + ': ' + e.message); }
  }
  // The pre-2.2 migration backup also carries error/health history: merge it back in.
  for (const name of ['errors.json', 'health.json']) {
    if (!data.files[name] || (only && !only.includes(name))) continue;
    try { store.importLegacyDoc(name, data.files[name]); done.push(name); } catch (e) { failed.push(name + ': ' + e.message); }
  }
  // drop every cache so nothing stale survives the restore
  _cfgCache = null; _cfgMtime = 0; _usrCache = null; _usrMtime = 0; _recentAdds = null; _v2State = null;
  libCache = null; rssState = null; netflixTitles.reload(); ftpServer.start();
  _favsCache = null; _favsMtime = 0;
  if (data.files['health.json']) { const h = store.kv.get('health', null); if (h) healthState = { services: h.services || {}, events: h.events || [] }; }
  try { sessions.clear(); } catch (e) {}      // old sessions won't match restored users
  return { ok: failed.length === 0, restored: done, failed, safetyCopy: before.name || null };
}

/* ---------- notifications ----------
   One small dispatcher that speaks each service's own webhook format. Tokens/URLs are
   stored server-side and masked in the API so they never leak back to the browser. */
function maskUrl (u) {
  const s = String(u || '');
  if (!s) return '';
  if (s.length <= 24) return s.slice(0, 6) + '…';
  return s.slice(0, 18) + '…' + s.slice(-6);
}
// HTTP headers are Latin-1 only; ntfy reads RFC 2047 encoded words, so "⬇ Title" still arrives intact
function ntfyHeader (v) {
  v = String(v || '');
  return /^[\x20-\x7e]*$/.test(v) ? v : '=?UTF-8?B?' + Buffer.from(v, 'utf8').toString('base64') + '?=';
}
const NOTIFY_KINDS = ['discord', 'fluxer', 'slack', 'telegram', 'ntfy', 'gotify', 'pushover', 'pushbullet', 'webhook', 'email'];
// Fluxer (2.33): its webhooks take Discord-style messages. The URL copied from Fluxer is used as it is (self-hosted
// instances have their own); "id/token" alone means fluxer.app. A /slack or /github ending is dropped.
function fluxerUrl (v) {
  v = String(v || '').trim();
  if (/^[0-9]+\/[A-Za-z0-9_.-]+$/.test(v)) return 'https://api.fluxer.app/v1/webhooks/' + v;
  return v.replace(/\/+(slack|github)\/?$/i, '').replace(/\/+$/, '');
}
function notifyPayload (kind, target, ev) {
  const title = ev.title || 'MEDIARR';
  const body = ev.message || '';
  const text = title + (body ? '\n' + body : '');
  const colorMap = { good: 0x4ade80, warn: 0xe8b04b, bad: 0xf4607a, info: 0x35c5f0 };
  switch (kind) {
    case 'discord':
      return { url: target.url, method: 'POST', json: { username: 'MEDIARR', embeds: [{ title, description: body.slice(0, 3800), color: colorMap[ev.level || 'info'] || colorMap.info, timestamp: new Date().toISOString() }] } };
    case 'fluxer':
      return { url: fluxerUrl(target.url), method: 'POST', json: { username: 'MEDIARR', embeds: [{ title: title.slice(0, 256), description: body.slice(0, 3800), color: colorMap[ev.level || 'info'] || colorMap.info, timestamp: new Date().toISOString() }] } };
    case 'slack':
      return { url: target.url, method: 'POST', json: { text: '*' + title + '*' + (body ? '\n' + body : '') } };
    case 'telegram': {
      // url holds "botToken:chatId" or a full api url
      let botToken = target.url, chatId = target.extra || '';
      if (target.url.includes('|')) { const p2 = target.url.split('|'); botToken = p2[0]; chatId = p2[1]; }
      return { url: 'https://api.telegram.org/bot' + botToken + '/sendMessage', method: 'POST',
               json: { chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true } };
    }
    case 'ntfy':
      return { url: target.url, method: 'POST', body: body || title,
               headers: { Title: ntfyHeader(title.slice(0, 200)), Priority: ev.level === 'bad' ? '4' : ev.level === 'warn' ? '4' : '3', Tags: ev.level === 'bad' ? 'rotating_light' : ev.level === 'good' ? 'white_check_mark' : 'information_source' } };
    case 'gotify':
      return { url: target.url, method: 'POST', json: { title, message: body || title, priority: ev.level === 'bad' ? 8 : 4 } };
    case 'pushover':
      return { url: 'https://api.pushover.net/1/messages.json', method: 'POST',
               form: { token: (target.url || '').split('|')[0], user: (target.url || '').split('|')[1] || target.extra || '', title, message: body || title, priority: ev.level === 'bad' ? 1 : 0 } };
    case 'pushbullet':
      return { url: 'https://api.pushbullet.com/v2/pushes', method: 'POST',
               headers: { 'Access-Token': target.url }, json: { type: 'note', title, body: body || title } };
    case 'webhook':
    default:
      return { url: target.url, method: 'POST', json: { app: 'mediarr', event: ev.event || '', level: ev.level || 'info', title, message: body, ts: Date.now() } };
  }
}
async function sendNotification (target, ev) {
  if (ev.card) {
    let spec = null;
    try {
      const colorMap = { good: 0x4ade80, warn: 0xe8b04b, bad: 0xf4607a, info: 0x35c5f0 };
      spec = notifyMedia.payload(target.kind, target, ev, { settings: notifyMedia.settings(readConfig()), color: colorMap[ev.level || 'info'] || colorMap.info, fluxerUrl });
    } catch (_) { spec = null; }
    if (spec && spec.url) {
      if (spec.attachUrl) await attachNotifyImage(spec);
      const r = await sendNotificationSpec(spec);
      if (r.ok) return r;
      // e.g. Telegram couldn't fetch the poster: send the plain notification instead
      const plain = await sendNotificationSpec(notifyPayload(target.kind, target, Object.assign({}, ev, { card: null })));
      return plain.ok ? plain : r;
    }
  }
  return sendNotificationSpec(notifyPayload(target.kind, target, ev));
}
// Pushover takes the picture itself, not a link to it
async function attachNotifyImage (spec) {
  try {
    const up = await upstream(spec.attachUrl, { method: 'GET', headers: { Accept: 'image/*' }, timeout: 8000 });
    const type = String(up.headers['content-type'] || '').split(';')[0].trim();
    if (up.status === 200 && /^image\//.test(type) && up.body.length > 0 && up.body.length < 2500000) {
      spec.form.attachment_base64 = up.body.toString('base64');
      spec.form.attachment_type = type;
    }
  } catch (_) {}
}
async function sendNotificationSpec (spec) {
  if (!spec || !spec.url) return { ok: false, message: 'no url' };
  let body = null;
  const headers = Object.assign({ 'User-Agent': 'MEDIARR/1.0' }, spec.headers || {});
  if (spec.json) { body = Buffer.from(JSON.stringify(spec.json)); headers['Content-Type'] = 'application/json'; }
  else if (spec.form) { body = Buffer.from(new URLSearchParams(spec.form).toString()); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
  else if (spec.body) { body = Buffer.from(String(spec.body)); headers['Content-Type'] = 'text/plain; charset=utf-8'; }
  if (body) headers['Content-Length'] = body.length;
  try {
    const up = await upstream(spec.url, { method: spec.method || 'POST', headers, body, timeout: 15000 });
    if (up.status >= 400) return { ok: false, message: 'HTTP ' + up.status + ' ' + up.body.toString('utf8').slice(0, 120) };
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
}
const notifyRecent = new Map();
function notify (event, title, message, level, media) {
  try {
    v2InboxPush({ event, title, message, level: level || 'info', ts: Date.now() });
    const cfg = readConfig().notify;
    if (!cfg.enabled) return;
    if (cfg.events && cfg.events[event] === false) return;
    const targets = (cfg.targets || []).filter(t => t.enabled !== false && t.url);
    if (!targets.length) return;
    // don't repeat the same alert within 5 minutes
    const key = event + '|' + title;
    if (Date.now() - (notifyRecent.get(key) || 0) < 300000) return;
    notifyRecent.set(key, Date.now());
    if (notifyRecent.size > 300) { const cut = Date.now() - 900000; for (const [k, t] of notifyRecent) if (t < cut) notifyRecent.delete(k); }
    const ev = { event, title, message, level: level || 'info' };
    const send = () => {
      for (const t of targets) {
        sendNotification(t, ev).then(r => { if (!r.ok) logError('notify:' + t.kind, r.message, t.name || ''); }).catch(() => {});
      }
    };
    // movies, shows and music: add the poster, details and links (looked up first, at most a few seconds)
    if (media && media.svc && notifyMedia.settings(readConfig()).enabled) {
      notifyMedia.build(media).then(card => { ev.card = card; send(); }).catch(send);
    } else send();
  } catch (e) {}
}
const notifyMedia = require('./notify-media').createNotifyMedia({ arrItem: (svc, id) => arrItem(svc, id), tmdbJson: p => tmdbJson(p), readConfig: () => readConfig() });
// what the notification's card is about: the webhook's quality and size for downloads
function notifyFileInfo (svc, body) {
  const f = body.movieFile || body.episodeFile || (Array.isArray(body.episodeFiles) && body.episodeFiles[0]) || (Array.isArray(body.trackFiles) && body.trackFiles[0]) || null;
  const q = (f && f.quality) || (body.release && body.release.quality) || '';
  const quality = typeof q === 'string' ? q : (q && q.quality && q.quality.name) || '';
  let size = f && Number(f.size) || 0;
  if (Array.isArray(body.episodeFiles) && body.episodeFiles.length > 1) size = body.episodeFiles.reduce((a, x) => a + (Number(x.size) || 0), 0);
  return { quality: String(quality || '').slice(0, 60), size };
}

function findUser (username) { return readUsers().users.find(u => u.username.toLowerCase() === String(username || '').toLowerCase()); }
function userApproved (u) { return !!u && u.approved !== false; }
function findUsersByPlexAccountId (id) {
  const key = String(id == null ? '' : id);
  if (!key) return [];
  return readUsers().users.filter(u => u.plex && (
    (u.plex.accountId != null && String(u.plex.accountId) === key) ||
    (u.plex.accountId == null && u.plex.id != null && String(u.plex.id) === key)
  ));
}
async function resolvePlexAccountMatch (plexId) {
  let matches = findUsersByPlexAccountId(plexId);
  if (matches.length || !plexId) return matches;
  // Older users may have switched to a Plex Home profile before accountId existed.
  // Resolve the stored root token once so the stable account can be recovered safely.
  const data = readUsers(); let changed = false;
  for (const u of data.users) {
    const px = u.plex || {}, root = px.rootToken || '';
    if (!root) continue;
    try {
      const acct = await plexJson('https://plex.tv/api/v2/user', root);
      const id = acct.ok && acct.data && acct.data.id != null ? String(acct.data.id) : '';
      if (!id) continue;
      if (String(px.accountId || '') !== id) { px.accountId = acct.data.id; u.plex = px; changed = true; }
    } catch (_) {}
  }
  if (changed) writeUsers(data);
  return findUsersByPlexAccountId(plexId);
}
function pendingRegistrations () {
  return readUsers().users.filter(u => !userApproved(u)).sort((a,b)=>(a.requestedAt||a.createdAt||0)-(b.requestedAt||b.createdAt||0));
}
function registrationUsername (raw) {
  const u = String(raw || '').trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(u)) return '';
  return u;
}
function uniquePlexUsername (info) {
  const data = readUsers(), taken = new Set(data.users.map(u => String(u.username || '').toLowerCase()));
  let base = String((info && (info.username || info.title)) || '').trim()
    .replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '').replace(/^[-_.]+|[-_.]+$/g, '');
  if (base.length < 3) base = 'plex_user';
  base = base.slice(0, 32);
  if (!taken.has(base.toLowerCase())) return base;
  const suffix = String((info && info.id) || crypto.randomBytes(3).toString('hex')).replace(/[^A-Za-z0-9]/g, '').slice(-8) || 'user';
  let candidate = (base.slice(0, Math.max(3, 39 - suffix.length)) + '_' + suffix).slice(0, 40);
  let n = 2;
  while (taken.has(candidate.toLowerCase())) candidate = (base.slice(0, 34) + '_' + suffix.slice(-3) + n++).slice(0, 40);
  return candidate;
}
function announceRegistration (u) {
  const method = u.registrationMethod === 'plex' ? 'Plex' : 'username/password';
  try { notify('registration', '👤 New MEDIARR access request', u.username + ' registered with ' + method + ' and is waiting for approval.', 'info'); } catch (_) {}
  try { realtimePush('registration.pending', { username: u.username, method, requestedAt: u.requestedAt || u.createdAt || Date.now() }); } catch (_) {}
}

/* ---------- per-user theme + personal API key ---------- */
const THEME_VARS = ['bg', 'bg2', 'panel', 'panel2', 'line', 'txt', 'muted', 'gold', 'gold-dim', 'radarr', 'sonarr', 'green', 'red'];
function cleanColor (v) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  if (/^#[0-9a-f]{3}$/i.test(v) || /^#[0-9a-f]{6}$/i.test(v) || /^#[0-9a-f]{8}$/i.test(v)) return v;
  if (/^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)$/i.test(v)) return v;
  if (/^hsla?\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*(,\s*[\d.]+\s*)?\)$/i.test(v)) return v;
  return '';
}
function sanitizeTheme (t) {
  const out = { base: (t && t.base === 'light') ? 'light' : 'dark', modes: { dark: {}, light: {} } };
  const src = (t && t.modes) || {};
  for (const mode of ['dark', 'light']) {
    const m = src[mode] || {};
    for (const k of THEME_VARS) { const c = cleanColor(m[k]); if (c) out.modes[mode][k] = c; }
  }
  // migrate the older single-palette shape into whichever base it was saved under
  if (t && t.vars && !t.modes) {
    for (const k of THEME_VARS) { const c = cleanColor(t.vars[k]); if (c) out.modes[out.base][k] = c; }
  }
  return out;
}
function userTheme (username) { const u = findUser(username); return (u && u.theme) ? sanitizeTheme(u.theme) : { base: 'dark', modes: { dark: {}, light: {} } }; }
const APPEARANCE_DEFAULTS = { theme: 'mediarr', font: 'default', size: 'md', hoverDelay: 'normal', coverSize: 'default', snow: 'season' };
const APPEARANCE_CHOICES = {
  font: ['default', 'system', 'serif', 'mono', 'classic'], size: ['sm', 'md', 'lg', 'xl'],
  hoverDelay: ['instant', 'short', 'normal', 'long', 'xlong'], coverSize: ['smallest', 'small', 'default', 'large', 'largest'],
  snow: ['season', 'on', 'off']   // 2.32: falling snow + snow on the logo and panels
};
function sanitizeAppearance (b) {
  b = b && typeof b === 'object' ? b : {};
  const out = Object.assign({}, APPEARANCE_DEFAULTS);
  if (typeof b.theme === 'string' && /^[a-z0-9-]{1,32}$/.test(b.theme)) out.theme = b.theme;   // theme names live in appearance.js
  for (const k of Object.keys(APPEARANCE_CHOICES)) if (APPEARANCE_CHOICES[k].includes(b[k])) out[k] = b[k];
  return out;
}
function userAppearance (username) { const u = findUser(username); return sanitizeAppearance(u && u.appearance); }
function setUserField (username, field, value) {
  const data = readUsers();
  const u = data.users.find(x => x.username.toLowerCase() === String(username).toLowerCase());
  if (!u) return false;
  if (value == null) delete u[field]; else u[field] = value;
  writeUsers(data); return true;
}
function newApiKey () { return 'mk_' + crypto.randomBytes(24).toString('hex'); }
function findUserByApiKey (key) {
  key = String(key || '').trim();
  if (!key || key.length < 8) return null;
  return readUsers().users.find(u => userApproved(u) && u.apiKey && crypto.timingSafeEqual(
    Buffer.from(String(u.apiKey).padEnd(80, '\0').slice(0, 80)),
    Buffer.from(key.padEnd(80, '\0').slice(0, 80)))) || null;
}
function apiKeyFromReq (req, u) {
  return String(req.headers['x-api-key'] || u.searchParams.get('api_key') || '').trim();
}
// scrypt runs on libuv's thread pool, so a login no longer freezes every other request
// (including active streams) for the ~50–100ms the hash takes.
function scryptHex (password, salt) {
  return new Promise((resolve, reject) => crypto.scrypt(String(password), salt, 64, (err, key) => err ? reject(err) : resolve(key.toString('hex'))));
}
async function hashPassword (password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return { salt, hash: await scryptHex(password, salt) };
}
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
async function verifyPassword (password, salt, hash) {
  if (!salt || !hash) { await scryptHex(password, DUMMY_SALT).catch(() => {}); return false; }   // same timing for unknown users
  const h = await scryptHex(password, salt);
  const a = Buffer.from(h), b = Buffer.from(String(hash));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* Login sessions survive restarts and updates: they are mirrored to mediarr.db.
   Only a SHA-256 of each token is stored, so the database alone can't be used to
   sign in. Lookups stay in memory; the expiry is re-saved at most once a minute
   (streaming touches the session on every range request). */
class PersistentSessions extends Map {
  constructor () {
    super();
    try { for (const r of store.sessions.loadValid(Date.now())) { Object.defineProperty(r.value, '_saved', { value: r.value.expires, writable: true, enumerable: false, configurable: true }); super.set(r.hash, r.value); } }
    catch (e) { console.error('  sessions: ' + e.message); }
  }
  get (tok) { return super.get(store.sha256(tok)); }
  has (tok) { return super.has(store.sha256(tok)); }
  set (tok, v) {
    const h = store.sha256(tok);
    super.set(h, v);
    if (v && (v._saved == null || Math.abs(v.expires - v._saved) > 60000)) {
      try { store.sessions.put(h, v); Object.defineProperty(v, '_saved', { value: v.expires, writable: true, enumerable: false, configurable: true }); } catch (e) {}
    }
    return this;
  }
  delete (tok) { const h = store.sha256(tok); try { store.sessions.del(h); } catch (e) {} return super.delete(h); }
  clear () { try { store.sessions.clear(); } catch (e) {} return super.clear(); }
  // Iteration yields hashed keys, so expiry cleanup goes through here.
  prune (now) { for (const [h, v] of super.entries()) if (!v || v.expires < now) { try { store.sessions.del(h); } catch (e) {} super.delete(h); } }
}
const sessions = new PersistentSessions();   // token -> { username, expires }
function parseCookies (req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function currentUser (req) {
  const tok = parseCookies(req).mediarr_session;
  if (!tok) return null;
  const s = sessions.get(tok);
  if (!s || s.expires < Date.now()) { if (s) sessions.delete(tok); return null; }
  const u = findUser(s.username);
  if (!u || !userApproved(u)) { sessions.delete(tok); return null; }
  return u;
}
/* Someone actively watching or downloading shouldn't be logged out mid-stream, so any
   media activity pushes their session out another full hour (and refreshes the cookie). */
function keepSessionAlive (req, res, why) {
  const tok = parseCookies(req).mediarr_session;
  if (!tok) return false;
  const s = sessions.get(tok);
  if (!s) return false;
  const now = Date.now();
  if (s.expires < now) return false;
  s.expires = now + SESSION_MS;
  s.lastActivity = now;
  s.activity = why || 'media';
  sessions.set(tok, s);
  // Refresh the browser cookie too, but not on every byte-range request.
  if (res && !res.headersSent && (now - (s.cookieRefreshed || 0) > 60000)) {
    s.cookieRefreshed = now;
    try {
      const secure = isSecureRequest(req) ? ' Secure;' : '';
      res.setHeader('Set-Cookie', `mediarr_session=${tok}; HttpOnly;${secure} SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_MS / 1000)}`);
    } catch (e) {}
  }
  return true;
}
// Who is currently streaming or downloading through MEDIARR (last 2 minutes of activity).
const activeMedia = new Map();   // username -> { what, path, at }
function markMediaActivity (user, what, rel) {
  if (!user) return;
  activeMedia.set(user.username, { what, path: rel || '', at: Date.now() });
  if (activeMedia.size > 200) { const cut = Date.now() - 600000; for (const [k, v] of activeMedia) if (v.at < cut) activeMedia.delete(k); }
}
function activeMediaList (windowMs) {
  const cut = Date.now() - (windowMs || 120000);
  const out = [];
  for (const [username, v] of activeMedia) if (v.at >= cut) out.push({ username, what: v.what, path: v.path, secondsAgo: Math.round((Date.now() - v.at) / 1000) });
  return out;
}
// Is this request effectively HTTPS? Behind Caddy/nginx the TLS terminates at the proxy,
// which tells us via X-Forwarded-Proto. SECURE_COOKIES=1 forces it on regardless.
function isSecureRequest (req) {
  if (process.env.SECURE_COOKIES === '1') return true;
  const xfp = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfp) return xfp === 'https';
  return !!(req.socket && req.socket.encrypted);
}
function createSession (req, res, username) {
  const tok = crypto.randomBytes(32).toString('hex');
  sessions.set(tok, { username, expires: Date.now() + SESSION_MS });
  const secure = isSecureRequest(req) ? ' Secure;' : '';   // only over HTTPS, so local HTTP still works
  res.setHeader('Set-Cookie', `mediarr_session=${tok}; HttpOnly;${secure} SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_MS/1000)}`);
}
function clearSession (req, res) {
  const tok = parseCookies(req).mediarr_session;
  if (tok) sessions.delete(tok);
  const secure = isSecureRequest(req) ? ' Secure;' : '';
  res.setHeader('Set-Cookie', `mediarr_session=; HttpOnly;${secure} SameSite=Lax; Path=/; Max-Age=0`);
}
/* What a user may add. Stored as u.canAdd = { movies, tv, music }; anything not set to false is allowed,
   so accounts from before 2.5 keep every permission. Admins can always add everything. */
const ADD_KINDS = ['movies', 'tv', 'music'];
const SVC_ADD_KIND = { radarr: 'movies', sonarr: 'tv', lidarr: 'music' };
const ADD_KIND_LABEL = { movies: 'movies', tv: 'TV shows', music: 'music' };
function userCanAdd (u) {
  const c = (u && u.canAdd) || {}, o = {};
  for (const k of ADD_KINDS) o[k] = !u || u.role === 'admin' || c[k] !== false;
  return o;
}
function addAllowed (u, svc) { return userCanAdd(u)[SVC_ADD_KIND[svc]] !== false; }
function addDeniedMessage (svc) { return "Your account isn't allowed to add " + ADD_KIND_LABEL[SVC_ADD_KIND[svc]] + '. Ask an admin if you need this.'; }
function parseCanAdd (v) {
  if (!v || typeof v !== 'object') return null;
  const o = {};
  for (const k of ADD_KINDS) if (typeof v[k] === 'boolean') o[k] = v[k];
  return o;
}
function publicUser (u, withCounts) {
  const o = {
    username: u.username, role: u.role, dailyLimit: u.dailyLimit, createdAt: u.createdAt,
    approved: userApproved(u), registrationMethod: u.registrationMethod || 'local',
    requestedAt: u.requestedAt || null, approvedAt: u.approvedAt || null,
    hasPassword: !!u.hash, plexUsername: (u.plex && u.plex.username) || '',
    canAdd: userCanAdd(u)
  };
  if (withCounts) o.addedToday = addsTodayCount(u.username);
  return o;
}

/* ---------- add log (what each user added) ----------
   Stored in mediarr.db with up to 50,000 entries of history (it was capped at 3,000).
   The most recent entries are also kept in memory for the home page, request lists
   and daily-limit checks; the admin Activity page queries the full history. */
let _recentAdds = null;
function readAdds () {
  if (!_recentAdds) { try { _recentAdds = store.activity.recent(MAX_ADDS_LOG); } catch (e) { _recentAdds = []; } }
  return { adds: _recentAdds };
}
function logAdd (entry) {
  try { store.activity.add(entry); } catch (e) { console.error('activity log: ' + e.message); }
  const a = readAdds().adds; a.unshift(entry); if (a.length > MAX_ADDS_LOG) a.length = MAX_ADDS_LOG;
  try { realtimePush('activity', { service: entry.service || '', type: entry.type || '', title: entry.title || '', username: entry.username || '' }); } catch (_) {}
}

/* ---------- favorite TV shows (per user) ---------- */
// Favorites are read on every home page and detail view; re-parse only when the file changes.
let _favsCache = null, _favsMtime = 0;
function readFavs () {
  try {
    const st = fs.statSync(FAVS_PATH);
    if (_favsCache && st.mtimeMs === _favsMtime) return _favsCache;
    _favsCache = JSON.parse(fs.readFileSync(FAVS_PATH, 'utf8')); _favsMtime = st.mtimeMs;
    return _favsCache;
  } catch (e) { return { users: {} }; }
}
function writeFavs (f) { fs.writeFileSync(FAVS_PATH, JSON.stringify(f, null, 2)); _favsCache = null; _favsMtime = 0; }
function favKey (it) {
  if (it.imdbId) return 'imdb:' + String(it.imdbId).toLowerCase();
  if (it.tvdbId) return 'tvdb:' + it.tvdbId;
  if (it.tmdbId) return 'tmdb:' + it.tmdbId;
  return 'name:' + String(it.title || '').trim().toLowerCase();
}
function userFavs (username) { const f = readFavs(); return (f.users && f.users[username]) || []; }
function normTitle (s) { return String(s || '').toLowerCase().replace(/\(\d{4}\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

// Server-side JSON GET against Radarr/Sonarr (returns null instead of throwing).
async function arrJson (svc, subPath) {
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) return null;
  try {
    const up = await upstream(normUrl(cfg.url) + subPath, { headers: { 'X-Api-Key': cfg.apiKey, 'Accept': 'application/json' } });
    if (up.status >= 400) return null;
    return JSON.parse(up.body.toString('utf8'));
  } catch (e) { return null; }
}
async function tmdbJson (subPath) {
  const key = readConfig().tmdb.apiKey;
  if (!key) return null;
  try {
    const sep = subPath.includes('?') ? '&' : '?';
    const up = await upstream(TMDB + subPath + sep + 'api_key=' + encodeURIComponent(key), { headers: { Accept: 'application/json' } });
    if (up.status >= 400) return null;
    return JSON.parse(up.body.toString('utf8'));
  } catch (e) { return null; }
}

/* Watched-episode index from Plex, cached briefly (one pass over TV sections). */
let _plexWatched = { ts: 0, set: null, shows: null };
async function plexWatchedIndex () {
  const now = Date.now();
  if (_plexWatched.set && (now - _plexWatched.ts) < 60000) return _plexWatched;
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token) return { ts: now, set: new Set(), shows: new Map() };
  const base = normUrl(cfg.url), headers = { 'X-Plex-Token': cfg.token, Accept: 'application/json' };
  const set = new Set(), shows = new Map();
  try {
    const list = await upstream(base + '/library/sections', { headers });
    let dirs = [];
    try { dirs = (JSON.parse(list.body.toString('utf8')).MediaContainer || {}).Directory || []; } catch (e) {}
    for (const d of dirs.filter(x => x.type === 'show')) {
      try {
        const ep = await upstream(base + '/library/sections/' + encodeURIComponent(d.key) + '/all?type=4', { headers });
        let metas = [];
        try { metas = (JSON.parse(ep.body.toString('utf8')).MediaContainer || {}).Metadata || []; } catch (e) {}
        for (const m of metas) {
          if (!(m.viewCount > 0)) continue;
          const show = normTitle(m.grandparentTitle), s = Number(m.parentIndex), e = Number(m.index);
          if (!show || !Number.isFinite(s) || !Number.isFinite(e)) continue;
          set.add(show + '|' + s + '|' + e);
          const cur = shows.get(show);
          if (!cur || s > cur.season || (s === cur.season && e > cur.episode)) shows.set(show, { season: s, episode: e });
        }
      } catch (e) { /* skip a section that fails */ }
    }
  } catch (e) { /* Plex unreachable — return what we have */ }
  _plexWatched = { ts: now, set, shows };
  return _plexWatched;
}

/* Next upcoming episode for each of a user's favorite shows. */
async function favoritesUpcoming (username, res) {
  const favs = userFavs(username);
  if (!favs.length) return sendJSON(res, 200, { items: [], favorites: 0 });
  const seriesRes = await arrListAll('sonarr', '/api/v3/series');
  const series = seriesRes.ok ? seriesRes.items : [];
  const watched = await plexWatchedIndex();
  const now = Date.now();
  const items = [];
  for (const f of favs) {
    let next = null, prev = null, poster = f.poster || '';
    const match = series.find(s =>
      (f.tvdbId && s.tvdbId === Number(f.tvdbId)) ||
      (f.imdbId && s.imdbId && String(s.imdbId).toLowerCase() === String(f.imdbId).toLowerCase()) ||
      normTitle(s.title) === normTitle(f.title));
    if (match) {
      const eps = (await arrJson('sonarr', '/api/v3/episode?seriesId=' + match.id)) || [];
      const dated = eps.filter(e => e.airDateUtc && e.seasonNumber > 0);
      const future = dated.filter(e => new Date(e.airDateUtc).getTime() > now).sort((a, b) => new Date(a.airDateUtc) - new Date(b.airDateUtc));
      const past = dated.filter(e => new Date(e.airDateUtc).getTime() <= now).sort((a, b) => new Date(b.airDateUtc) - new Date(a.airDateUtc));
      if (future[0]) next = { season: future[0].seasonNumber, episode: future[0].episodeNumber, name: future[0].title || '', airDate: future[0].airDateUtc };
      if (past[0])   prev = { season: past[0].seasonNumber, episode: past[0].episodeNumber, name: past[0].title || '', airDate: past[0].airDateUtc };
    } else if (f.tmdbId) {
      const tv = await tmdbJson('/tv/' + f.tmdbId);
      if (tv) {
        if (tv.next_episode_to_air) next = { season: tv.next_episode_to_air.season_number, episode: tv.next_episode_to_air.episode_number, name: tv.next_episode_to_air.name || '', airDate: tv.next_episode_to_air.air_date };
        if (tv.last_episode_to_air) prev = { season: tv.last_episode_to_air.season_number, episode: tv.last_episode_to_air.episode_number, name: tv.last_episode_to_air.name || '', airDate: tv.last_episode_to_air.air_date };
      }
    }
    const key = normTitle(f.title);
    const seenPrev = !!(prev && watched.set.has(key + '|' + prev.season + '|' + prev.episode));
    items.push({ key: f.key, title: f.title, poster, tvdbId: f.tvdbId || null, imdbId: f.imdbId || '', tmdbId: f.tmdbId || null,
      next, prev, watchedPrev: seenPrev, inSonarr: !!match });
  }
  items.sort((a, b) => {
    if (a.next && b.next) return new Date(a.next.airDate) - new Date(b.next.airDate);
    if (a.next) return -1; if (b.next) return 1;
    return String(a.title).localeCompare(String(b.title));
  });
  sendJSON(res, 200, { items, favorites: favs.length });
}

/* ---------- personalized user home ---------- */
const homeRecCache = new Map();
function homePosterFromArr (it) {
  const p = it && Array.isArray(it.images) && it.images[0];
  return p ? (p.remoteUrl || p.url || '') : '';
}
function homePlexWebUrl (machineIdentifier, key) {
  if (!machineIdentifier || !key) return '';
  return 'https://app.plex.tv/desktop/#!/server/' + encodeURIComponent(machineIdentifier)
    + '/details?key=' + encodeURIComponent(key);
}
async function homePlexMachineIdentifier () {
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token) return '';
  try {
    const r = await plexJson(normUrl(cfg.url) + '/identity', cfg.token);
    return r.ok ? String((((r.data || {}).MediaContainer || {}).machineIdentifier) || '') : '';
  } catch (_) { return ''; }
}
async function homePlexHistory (username, limit) {
  const px = getUserPlex(username);
  const cfg = readConfig().plex;
  if (!px || !px.token) return { linked: false, configured: !!cfg.url, items: [] };
  if (!cfg.url) return { linked: true, configured: false, items: [] };
  const base = normUrl(cfg.url);
  let acctId = await plexServerAccountId(base, px.token, px);
  if (acctId != null && px.accountId == null) { px.accountId = acctId; setUserPlex(username, px); }
  const q = '?sort=viewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=' + Math.max(1, Math.min(50, limit || 16))
    + (acctId != null ? '&accountID=' + encodeURIComponent(acctId) : '');
  let r = await plexJson(base + '/status/sessions/history/all' + q, px.token);
  // Admin-token fallback is allowed only when we know the exact Plex account id.
  if (!r.ok && cfg.token && acctId != null) r = await plexJson(base + '/status/sessions/history/all' + q, cfg.token);
  if (!r.ok) return { linked: true, configured: true, items: [], error: r.message || ('HTTP ' + r.status) };
  const machine = await homePlexMachineIdentifier();
  const items = plexItemsFrom(r.data).map(m => {
    const x = plexCard(m, 'pms');
    x.webUrl = homePlexWebUrl(machine, x.key);
    return x;
  });
  return { linked: true, configured: true, account: px.username || username, items };
}
async function homePlexContinue (username, limit) {
  const px = getUserPlex(username);
  const cfg = readConfig().plex;
  if (!px || !px.token) return { linked: false, configured: !!cfg.url, items: [] };
  if (!cfg.url) return { linked: true, configured: false, items: [] };
  const base = normUrl(cfg.url), size = Math.max(1, Math.min(30, limit || 16));
  const attempts = [
    base + '/hubs/home/continueWatching?X-Plex-Container-Start=0&X-Plex-Container-Size=' + size + '&includeMeta=1',
    base + '/hubs?count=' + size + '&onlyTransient=1'
  ];
  let raw = [];
  for (const url of attempts) {
    const r = await plexJson(url, px.token);
    if (!r.ok) continue;
    const mc = (r.data || {}).MediaContainer || {};
    if (Array.isArray(mc.Metadata)) raw = mc.Metadata;
    if (!raw.length && Array.isArray(mc.Hub)) {
      const hub = mc.Hub.find(h => /continue/i.test(String(h.title || h.identifier || h.type || '')));
      if (hub && Array.isArray(hub.Metadata)) raw = hub.Metadata;
    }
    if (raw.length) break;
  }
  const machine = await homePlexMachineIdentifier();
  const items = raw.slice(0, size).map(m => {
    const x = plexCard(m, 'pms');
    const dur = Number(x.duration) || 0, off = Number(x.viewOffset) || 0;
    x.progressPct = dur ? Math.max(0, Math.min(100, Math.round(off / dur * 100))) : 0;
    x.webUrl = homePlexWebUrl(machine, x.key);
    return x;
  });
  return { linked: true, configured: true, account: px.username || username, items };
}
async function homePlexWatchlist (username, limit) {
  const px = getUserPlex(username);
  if (!px || !px.token) return { linked: false, items: [] };
  const size = Math.max(1, Math.min(30, limit || 16));
  const url = PLEX_DISCOVER + '/library/sections/watchlist/all?includeCollections=1&includeExternalMedia=1&includeAdvanced=1&includeMeta=1'
    + '&X-Plex-Container-Start=0&X-Plex-Container-Size=' + size;
  try {
    const r = await upstream(url, { headers: plexHeaders(ensurePlexClientId(), px.token), timeout: 8000 });
    if (r.status < 200 || r.status >= 300) return { linked: true, items: [], error: 'HTTP ' + r.status };
    const data = JSON.parse(r.body.toString('utf8') || '{}');
    const raw = plexItemsFrom(data);
    return { linked: true, items: raw.slice(0, size).map(m => plexCard(m, 'meta')) };
  } catch (e) { return { linked: true, items: [], error: e.message }; }
}
async function homeUpcoming (username) {
  const favs = userFavs(username);
  if (!favs.length) return [];
  const seriesRes = await arrListAll('sonarr', '/api/v3/series');
  const series = seriesRes.ok ? seriesRes.items : [];
  const now = Date.now(), out = [];
  for (const f of favs.slice(0, 40)) {
    let next = null, match = series.find(x =>
      (f.tvdbId && Number(x.tvdbId) === Number(f.tvdbId)) ||
      (f.imdbId && x.imdbId && String(x.imdbId).toLowerCase() === String(f.imdbId).toLowerCase()) ||
      normTitle(x.title) === normTitle(f.title));
    if (match) {
      const eps = (await arrJson('sonarr', '/api/v3/episode?seriesId=' + match.id)) || [];
      const future = eps.filter(e => Number(e.seasonNumber) > 0 && e.airDateUtc && new Date(e.airDateUtc).getTime() > now)
        .sort((a,b) => new Date(a.airDateUtc) - new Date(b.airDateUtc));
      if (future[0]) next = {
        season: Number(future[0].seasonNumber), episode: Number(future[0].episodeNumber),
        name: future[0].title || '', airDate: future[0].airDateUtc
      };
    } else if (f.tmdbId) {
      const tv = await tmdbJson('/tv/' + f.tmdbId);
      if (tv && tv.next_episode_to_air) next = {
        season: tv.next_episode_to_air.season_number, episode: tv.next_episode_to_air.episode_number,
        name: tv.next_episode_to_air.name || '', airDate: tv.next_episode_to_air.air_date
      };
    }
    if (next) out.push({
      type: 'series', service: 'sonarr',
      title: f.title, poster: f.poster || '', imdbId: f.imdbId || '', tmdbId: f.tmdbId || null,
      tvdbId: f.tvdbId || null, next, inSonarr: !!match
    });
  }
  out.sort((a,b) => new Date(a.next.airDate) - new Date(b.next.airDate));
  return out.slice(0, 16);
}
function homeRequests (username, limit) {
  const cache = readLibCache();
  const rows = readAdds().adds.filter(e =>
    e.username === username && ARR_SERVICES.includes(e.service) &&
    (e.type === 'movie' || e.type === 'series' || e.type === 'artist' || e.type === 'album'));
  const seen = new Set(), out = [];
  for (const e of rows) {
    const svc = svcParam(e.service);
    const k = svc + '|' + normTitle(e.title) + '|' + String(e.year || '');
    if (seen.has(k)) continue; seen.add(k);
    const items = cache[svc] && Array.isArray(cache[svc].items) ? cache[svc].items : [];
    // music requests are logged as "Artist" or "Artist — Album"; match the artist
    const wantTitle = svc === 'lidarr' ? String(e.title || '').split(' — ')[0] : e.title;
    const hit = items.find(x => normTitle(x.title) === normTitle(wantTitle) && (svc === 'lidarr' || !e.year || !x.year || String(x.year) === String(e.year)));
    let ready = false;
    if (hit) {
      ready = svc === 'radarr' ? !!hit.hasFile
        : svc === 'lidarr' ? !!(hit.statistics && Number(hit.statistics.trackFileCount) > 0)
        : !!(hit.statistics && Number(hit.statistics.episodeFileCount) > 0);
    }
    out.push({
      ts: e.ts, type: svc === 'lidarr' ? (e.type || 'artist') : svc === 'sonarr' ? 'series' : 'movie', service: svc, title: e.title || '', year: e.year || '',
      inLibrary: !!hit, ready, status: ready ? 'Available' : hit ? 'In library' : 'Requested',
      arrId: hit && hit.id || null, imdbId: hit && hit.imdbId || '',
      tmdbId: hit && hit.tmdbId || null, tvdbId: hit && hit.tvdbId || null,
      poster: homePosterFromArr(hit)
    });
    if (out.length >= (limit || 16)) break;
  }
  return out;
}
function homeRecentlyAvailable (limit) {
  const c = readLibCache(), all = [];
  for (const svc of ['radarr','sonarr']) {
    const items = c[svc] && Array.isArray(c[svc].items) ? c[svc].items : [];
    for (const x of items) {
      const ready = svc === 'radarr' ? !!x.hasFile
        : !!(x.statistics && Number(x.statistics.episodeFileCount) > 0);
      if (!ready) continue;
      all.push({
        type: svc === 'radarr' ? 'movie' : 'series', service: svc, arrId: x.id,
        title: x.title || '', year: x.year || '', imdbId: x.imdbId || '',
        tmdbId: x.tmdbId || null, tvdbId: x.tvdbId || null, added: x.added || '',
        poster: homePosterFromArr(x),
        progress: svc === 'sonarr' && x.statistics ? {
          downloaded: Number(x.statistics.episodeFileCount) || 0,
          total: Number(x.statistics.episodeCount) || 0
        } : null
      });
    }
  }
  all.sort((a,b) => {
    const at = a.added ? new Date(a.added).getTime() : 0, bt = b.added ? new Date(b.added).getTime() : 0;
    if (bt !== at) return bt - at;
    return String(a.title).localeCompare(String(b.title));
  });
  return all.slice(0, limit || 16);
}
async function homeRecommendations (username, history, favorites) {
  const cfg = readConfig();
  if (!cfg.tmdb.apiKey) return [];
  const cacheKey = username + '|' + (history[0] && (history[0].show || history[0].title) || '') + '|' + favorites.map(x=>x.key).slice(0,5).join(',');
  const old = homeRecCache.get(cacheKey);
  if (old && Date.now() - old.ts < 10 * 60000) return old.items;
  const seeds = [];
  for (const f of favorites) if (f.tmdbId) seeds.push({ type:'tv', id:Number(f.tmdbId), title:f.title });
  for (const h of history.slice(0, 8)) {
    const type = h.type === 'episode' || h.type === 'show' ? 'tv' : 'movie';
    const ids = h.ids || {};
    if (ids.tmdbId) seeds.push({ type, id:Number(ids.tmdbId), title:h.show || h.title });
    else seeds.push({ type, title:h.show || h.title, year:h.year || '' });
  }
  const seenSeeds = new Set(), unique = seeds.filter(x => {
    const k = x.type + '|' + (x.id || normTitle(x.title)); if (seenSeeds.has(k)) return false; seenSeeds.add(k); return true;
  }).slice(0, 2);
  const out = [], seen = new Set();
  for (const seed of unique) {
    let id = seed.id;
    if (!id && seed.title) {
      const d = await tmdbJson('/search/' + (seed.type === 'tv' ? 'tv' : 'movie') + '?query=' + encodeURIComponent(seed.title));
      const hits = d && d.results || [];
      const hit = (seed.year && hits.find(x => String((x.release_date || x.first_air_date || '')).slice(0,4) === String(seed.year))) || hits[0];
      id = hit && hit.id;
    }
    if (!id) continue;
    let d = await tmdbJson('/' + seed.type + '/' + id + '/recommendations?page=1');
    let rows = d && d.results || [];
    if (!rows.length) { d = await tmdbJson('/' + seed.type + '/' + id + '/similar?page=1'); rows = d && d.results || []; }
    for (const r of rows) {
      if (!r.poster_path) continue;
      const k = seed.type + ':' + r.id; if (seen.has(k)) continue; seen.add(k);
      out.push({
        type: seed.type === 'tv' ? 'series' : 'movie', tmdbId: r.id,
        title: r.title || r.name || '', year: String(r.release_date || r.first_air_date || '').slice(0,4),
        poster: 'https://image.tmdb.org/t/p/w342' + r.poster_path,
        overview: String(r.overview || '').slice(0, 300)
      });
      if (out.length >= 16) break;
    }
    if (out.length >= 16) break;
  }
  homeRecCache.set(cacheKey, { ts: Date.now(), items: out });
  if (homeRecCache.size > 100) for (const [k,v] of homeRecCache) if (Date.now() - v.ts > 3600000) homeRecCache.delete(k);
  return out;
}
async function homeDiscover () {
  if (!readConfig().tmdb.apiKey) return [];
  const [mv,tv] = await Promise.all([
    tmdbJson('/movie/now_playing?page=1'),
    tmdbJson('/tv/on_the_air?page=1')
  ]);
  const movies = ((mv && mv.results) || []).filter(x=>x.poster_path).slice(0,8).map(x=>({
    type:'movie',tmdbId:x.id,title:x.title||'',year:String(x.release_date||'').slice(0,4),
    poster:'https://image.tmdb.org/t/p/w342'+x.poster_path
  }));
  const shows = ((tv && tv.results) || []).filter(x=>x.poster_path).slice(0,8).map(x=>({
    type:'series',tmdbId:x.id,title:x.name||'',year:String(x.first_air_date||'').slice(0,4),
    poster:'https://image.tmdb.org/t/p/w342'+x.poster_path
  }));
  const out=[]; for(let i=0;i<Math.max(movies.length,shows.length);i++){ if(movies[i])out.push(movies[i]); if(shows[i])out.push(shows[i]); }
  return out.slice(0,16);
}
// Per-user playback positions live in mediarr.db (up to 1,000 titles per user).
function watchKey (rel) { return crypto.createHash('sha1').update(safeSegments(rel).join('/').toLowerCase()).digest('hex'); }
function watchProgressForPath (username, rel) {
  try { return store.watch.get(String(username || '').toLowerCase(), watchKey(rel)); } catch (e) { return null; }
}
function saveWatchProgress (username, body) {
  const rel = safeSegments(body.path || '').join('/');
  if (!rel) return null;
  const uk = String(username || '').toLowerCase();
  const key = watchKey(rel), prev = store.watch.get(uk, key) || {};
  const duration = Math.max(0, Number(body.duration) || Number(prev.duration) || 0);
  const position = Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, Number(body.position) || 0));
  const pct = duration > 0 ? Math.max(0, Math.min(100, Math.round(position / duration * 1000) / 10)) : 0;
  const completed = !!body.ended || (duration > 0 && pct >= 95);
  const m = body.meta || {};
  const rec = {
    path: rel,
    title: String(m.title || body.title || prev.title || rel.split('/').pop() || 'Media').slice(0, 300),
    show: String(m.show || prev.show || '').slice(0, 300),
    type: ['movie','episode'].includes(String(m.type)) ? String(m.type) : (prev.type || 'movie'),
    season: m.season != null ? Number(m.season) : (prev.season != null ? prev.season : null),
    episode: m.episode != null ? Number(m.episode) : (prev.episode != null ? prev.episode : null),
    year: m.year || prev.year || '',
    poster: String(m.poster || prev.poster || '').slice(0, 1000),
    imdbId: String(m.imdbId || prev.imdbId || '').slice(0, 40),
    tmdbId: m.tmdbId || prev.tmdbId || null,
    tvdbId: m.tvdbId || prev.tvdbId || null,
    position, duration, progressPct: pct, completed, updatedAt: Date.now()
  };
  // Starting a completed title from near the beginning makes it resumable again.
  if (prev.completed && duration > 0 && pct < 80 && !body.ended) rec.completed = false;
  try { store.watch.put(uk, key, rec); } catch (e) { logError('watch-progress', e.message, 'write'); }
  return rec;
}
function watchContinueForUser (username, limit) {
  let rows = []; try { rows = store.watch.forUser(String(username || '').toLowerCase()); } catch (e) {}
  return rows
    .filter(x => !x.completed && Number(x.duration) > 0 && Number(x.position) >= 10 && Number(x.progressPct) < 95)
    .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))
    .slice(0, Math.max(1, Math.min(50, limit || 18)))
    .map(x => Object.assign({ source: 'mediarr' }, x));
}
function playbackPlanFromProbe (rel, info) {
  if (!info) return { mode:'direct', decision:'Unknown', reason:'probe-failed' };
  const ext = path.extname(String(rel || '')).slice(1).toLowerCase();
  const v = String(info.video || '').toLowerCase(), a = String(info.audio || '').toLowerCase(), pix = String(info.pix || '').toLowerCase();
  const tenBit = /10|12/.test(pix), mp4ish = ['mp4','m4v','mov'].includes(ext), webm = ext === 'webm';
  const directVideo = !tenBit && ((mp4ish && ['h264','av1'].includes(v)) || (webm && ['vp8','vp9','av1'].includes(v)));
  const directAudio = (mp4ish && ['aac','mp3'].includes(a)) || (webm && ['opus','vorbis'].includes(a));
  const direct = directVideo && directAudio, hlsCopyVideo = !tenBit && v === 'h264', hlsCopyAudio = ['aac','mp3'].includes(a);
  if (direct) return { mode:'direct', decision:'Direct play', reason:'browser-compatible', video:v, audio:a, pixelFormat:pix, container:ext||info.format||'', duration:info.duration||0 };
  if (hlsCopyVideo && hlsCopyAudio) return { mode:'hls', decision:'Remux', reason:'container', forceVideo:false, transcodeAudio:false, video:v, audio:a, pixelFormat:pix, container:ext||info.format||'', duration:info.duration||0 };
  if (hlsCopyVideo) return { mode:'hls', decision:'Audio transcode', reason:'audio', forceVideo:false, transcodeAudio:true, video:v, audio:a, pixelFormat:pix, container:ext||info.format||'', duration:info.duration||0 };
  return { mode:'hls', decision:'Video transcode', reason:tenBit?'pixel-format':'video', forceVideo:true, transcodeAudio:!hlsCopyAudio, video:v, audio:a, pixelFormat:pix, container:ext||info.format||'', duration:info.duration||0 };
}
function ffprobeCodecsPromise (input) { return new Promise(resolve => ffprobeCodecs(input, resolve)); }
async function playbackDiagnostics (rel) {
  const cfg = readConfig().webdav || {}, clean = safeSegments(rel).join('/');
  const exists = await mediaRelativeExists(clean);
  const source = isLocalSource() ? 'local' : 'webdav';
  const displayPath = source === 'local' ? (localTarget(clean) || clean) : [cfg.folder || '', clean].filter(Boolean).join('/');
  let plan = { mode:'direct', decision:'Direct play', reason:'probe-unavailable', ffmpeg:!!FFMPEG, ffprobe:!!FFPROBE };
  if (exists && FFPROBE) {
    const input = mediaInput(cfg, clean);
    if (input) {
      const info = await ffprobeCodecsPromise(input);
      plan = Object.assign(playbackPlanFromProbe(clean, info), { ffmpeg:!!FFMPEG, ffprobe:!!FFPROBE });
    }
  }
  return { ok:true, source, sourceLabel:source==='local'?'Local folder':'WebDAV', path:clean, displayPath, exists, plan };
}
async function pathMappingTest (body) {
  const service = body.service === 'sonarr' ? 'sonarr' : 'radarr';
  const arrPath = slashMediaPath(body.arrPath || '');
  if (!arrPath) throw new Error('Enter a full Radarr/Sonarr file path');
  const bits = arrPath.split('/').filter(Boolean), fileName = bits.pop() || '', itemPath = bits.join('/');
  const root = slashMediaPath((readConfig()[service] && readConfig()[service].rootFolderPath) || '');
  const relative = root ? stripMediaRoot(arrPath, root).split('/').slice(1).join('/') || fileName : fileName;
  const candidates = playbackCandidateDetails(arrPath, relative, itemPath, root, service).slice(0, 10);
  let selected = null;
  for (const x of candidates) {
    x.exists = await mediaRelativeExists(x.path);
    if (!selected && x.exists) selected = x;
  }
  return {
    ok:true, service, arrPath, source:isLocalSource()?'local':'webdav',
    sourceRoot:isLocalSource()?(readConfig().webdav.localPath||''):(readConfig().webdav.folder||'/'),
    selected:selected ? selected.path : '',
    candidates
  };
}

async function userHomeData (me) {
  const favorites = userFavs(me.username).slice().sort((a,b)=>(b.ts||0)-(a.ts||0)).slice(0,20).map(x => Object.assign({}, x, { type: 'series', service: 'sonarr' }));
  const [history, cont, watchlist, upcoming, discover] = await Promise.all([
    homePlexHistory(me.username, 18).catch(e=>({linked:!!getUserPlex(me.username),configured:!!readConfig().plex.url,items:[],error:e.message})),
    homePlexContinue(me.username, 18).catch(e=>({linked:!!getUserPlex(me.username),configured:!!readConfig().plex.url,items:[],error:e.message})),
    homePlexWatchlist(me.username, 18).catch(e=>({linked:!!getUserPlex(me.username),items:[],error:e.message})),
    homeUpcoming(me.username).catch(()=>[]),
    homeDiscover().catch(()=>[])
  ]);
  const recs = await homeRecommendations(me.username, history.items || [], favorites).catch(()=>[]);
  return {
    ok:true, generatedAt:Date.now(),
    user:{ username:me.username, role:me.role, dailyLimit:me.dailyLimit||0, addedToday:me.addedToday||addsTodayCount(me.username), canAdd:userCanAdd(me) },
    plex:{
      linked:!!(history.linked || cont.linked || watchlist.linked),
      configured:!!readConfig().plex.url,
      account:history.account || cont.account || '',
      continueWatching:cont.items || [], recentlyWatched:history.items || [], watchlist:watchlist.items || [],
      errors:[history.error,cont.error,watchlist.error].filter(Boolean)
    },
    favorites, upcoming,
    continueWatching: watchContinueForUser(me.username,18),
    requests:homeRequests(me.username,18),
    recentlyAvailable:homeRecentlyAvailable(18),
    recommendations:recs,
    discover
  };
}

function startOfToday () { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
// Count only limit-relevant actions (adds + downloads) toward the daily limit — never plays.
function addsTodayCount (username) { try { return store.activity.countSince(username, startOfToday()); } catch (e) { return 0; } }

// Best-effort client IP. Behind Caddy/nginx the real client is in X-Forwarded-For (first hop);
// otherwise fall back to the socket address. Strips the IPv4-in-IPv6 "::ffff:" prefix.
// X-Forwarded-For is only honoured when the direct peer is a trusted proxy, so a client
// on the internet cannot pick its own IP to dodge rate limits or CAPTCHA binding.
// TRUST_PROXY=1 always trusts it, TRUST_PROXY=0 never does; by default loopback and
// private-network peers (Caddy/nginx on the host or a Docker network) are trusted.
const TRUST_PROXY = String(process.env.TRUST_PROXY || '').trim();
function stripV4Mapped (ip) { ip = String(ip || ''); return ip.indexOf('::ffff:') === 0 ? ip.slice(7) : ip; }
function isPrivatePeer (ip) {
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);
}
function clientIp (req) {
  const peer = stripV4Mapped(req.socket && req.socket.remoteAddress);
  const trust = TRUST_PROXY === '1' || (TRUST_PROXY !== '0' && isPrivatePeer(peer));
  const xff = trust ? (req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return stripV4Mapped(xff || peer);
}
// A single media play triggers many range/segment requests, so throttle to one log entry
// per user+file per 60s (re-watching later logs a fresh play, which is fine for monitoring).
const recentPlays = new Map();
function logPlayOnce (user, rel, req) {
  if (!user) return;
  const key = user.username + '|' + rel, now = Date.now();
  if (now - (recentPlays.get(key) || 0) < 60000) return;
  recentPlays.set(key, now);
  if (recentPlays.size > 500) { for (const [k, t] of recentPlays) if (now - t > 120000) recentPlays.delete(k); }
  logAdd({ ts: now, username: user.username, role: user.role, service: 'webdav', type: 'play', title: (rel || '').split('/').pop(), year: '', ip: clientIp(req) });
}

/* ---------- arr connection test (uses typed creds, falls back to stored) ---------- */
async function testService (svc, url, key) {
  const stored = readConfig()[svc];
  const base = normUrl(url || stored.url);
  const apiKey = key || stored.apiKey;
  if (!base || !apiKey) throw new Error('Missing URL or API key');
  const headers = { 'X-Api-Key': apiKey };
  const api = ARR_META[svc].api;

  const status  = await upstream(base + api + '/system/status', { headers });
  if (status.status === 401) throw new Error('Unauthorized — check the API key');
  if (status.status >= 400)  throw new Error('Server returned HTTP ' + status.status);
  const sys = JSON.parse(status.body.toString() || '{}');

  const prof = await upstream(base + api + '/qualityprofile', { headers });
  const fold = await upstream(base + api + '/rootfolder', { headers });
  const profiles = JSON.parse(prof.body.toString() || '[]');
  const folders  = JSON.parse(fold.body.toString() || '[]');
  const out = {
    name: sys.instanceName || sys.appName || svc,
    version: sys.version || '',
    profiles: profiles.map(p => ({ id: p.id, name: p.name })),
    folders:  folders.map(f => ({ path: f.path, freeSpace: f.freeSpace || 0, defaultQualityProfileId: f.defaultQualityProfileId || null, defaultMetadataProfileId: f.defaultMetadataProfileId || null }))
  };
  if (svc === 'lidarr') {
    // Lidarr also needs a metadata profile (which release types to track)
    const meta = await upstream(base + api + '/metadataprofile', { headers });
    let mp = []; try { mp = JSON.parse(meta.body.toString() || '[]'); } catch (_) {}
    out.metadataProfiles = (Array.isArray(mp) ? mp : []).map(p => ({ id: p.id, name: p.name }));
  }
  return out;
}

async function testTmdb (key) {
  const stored = readConfig().tmdb;
  const useKey = key || stored.apiKey;
  if (!useKey) throw new Error('Missing API key');
  const r = await upstream(TMDB + '/configuration?api_key=' + encodeURIComponent(useKey));
  if (r.status === 401) throw new Error('Invalid TMDB API key');
  if (r.status >= 400)  throw new Error('TMDB returned HTTP ' + r.status);
  return { name: 'TMDB', version: '' };
}

async function testPlex (url, token) {
  const stored = readConfig().plex;
  const base = normUrl(url || stored.url);
  const tok = token || stored.token;
  if (!base || !tok) throw new Error('Missing URL or token');
  const r = await upstream(base + '/identity', { headers: { 'X-Plex-Token': tok, 'Accept': 'application/json' } });
  if (r.status === 401) throw new Error('Unauthorized — check the Plex token');
  if (r.status >= 400)  throw new Error('Plex returned HTTP ' + r.status);
  let mc = {};
  try { mc = (JSON.parse(r.body.toString() || '{}').MediaContainer) || {}; } catch (e) {}
  return { name: 'Plex', version: mc.version || '' };
}

// Privacy: only first 4 chars of the username, and never expose IP / addresses.
function maskUser (name) {
  const n = String(name || '').trim();
  if (!n) return 'User';
  return n.slice(0, 4) + (n.length > 4 ? '…' : '');
}
// Admin-only technical detail: is Plex transcoding, and at what bitrate/quality.
function sessionTech (s) {
  const media = (s.Media && s.Media[0]) || {};
  const part = (media.Part && media.Part[0]) || {};
  const ts = s.TranscodeSession || part.TranscodeSession || null;
  const dec = (part.decision || media.decision || '').toLowerCase();
  const vDec = (ts && ts.videoDecision) || '';
  const aDec = (ts && ts.audioDecision) || '';
  let mode = 'Direct play';
  if (ts) {
    if (vDec === 'transcode') mode = 'Transcode';
    else if (aDec === 'transcode') mode = 'Direct stream (audio only)';
    else mode = 'Direct stream';
  } else if (dec === 'transcode') mode = 'Transcode';
  else if (dec === 'copy' || dec === 'directstream') mode = 'Direct stream';
  const kbps = Number(media.bitrate) || 0;                       // source bitrate
  const outKbps = ts ? (Number(ts.bitrate) || 0) : kbps;         // what's actually going out
  const t = {
    mode,
    videoDecision: vDec || (dec || 'directplay'),
    audioDecision: aDec || '',
    container: media.container || part.container || '',
    videoCodec: media.videoCodec || '',
    audioCodec: media.audioCodec || '',
    audioChannels: media.audioChannels || null,
    resolution: media.videoResolution ? String(media.videoResolution).toUpperCase() : '',
    width: media.width || null, height: media.height || null,
    sourceBitrateKbps: kbps,
    streamBitrateKbps: outKbps,
    throttled: ts ? !!ts.throttled : false,
    speed: ts && ts.speed != null ? Number(ts.speed) : null,     // <1 means the server can't keep up
    hwTranscode: ts ? !!(ts.transcodeHwEncoding || ts.transcodeHwDecoding) : false,
    progressPct: ts && ts.progress != null ? Math.round(Number(ts.progress)) : null
  };
  if (ts) {
    t.transcodeTo = [ts.videoCodec, ts.audioCodec].filter(Boolean).join(' / ');
    if (ts.width && ts.height) t.transcodeSize = ts.width + 'x' + ts.height;
  }
  return t;
}
function sanitizeSession (s) {
  const player = s.Player || {};
  const user = s.User || {};
  const out = {
    type: s.type,
    user: maskUser(user.title || (user.id != null ? 'id' + user.id : '')),
    state: player.state || '',
    device: player.product || player.title || player.platform || '',   // NOT player.address
    progress: (s.duration ? Math.min(100, Math.max(0, Math.round((Number(s.viewOffset || 0) / Number(s.duration)) * 100))) : null)
  };
  if (s.type === 'episode') {
    out.show = s.grandparentTitle || '';
    out.season = (s.parentIndex != null ? s.parentIndex : null);
    out.episode = (s.index != null ? s.index : null);
    out.episodeTitle = s.title || '';
  } else if (s.type === 'movie') {
    out.title = s.title || '';
    out.year = s.year || '';
  } else {
    out.title = s.title || s.grandparentTitle || '';
    out.subtitle = s.parentTitle || s.grandparentTitle || '';
  }
  return out;
}
/* ---------- Plex stream blocking by IP ---------- */
// Rules accept a plain IP (1.2.3.4), a wildcard (1.2.3.*), or CIDR (1.2.3.0/24).
function ipToInt (ip) {
  const p = String(ip).trim().split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const seg of p) { const v = Number(seg); if (!Number.isInteger(v) || v < 0 || v > 255) return null; n = (n * 256) + v; }
  return n;
}
function ipMatches (ip, rule) {
  ip = String(ip || '').trim(); rule = String(rule || '').trim();
  if (!ip || !rule) return false;
  if (rule.includes('/')) {
    const [net, bitsRaw] = rule.split('/');
    const bits = Number(bitsRaw);
    const a = ipToInt(ip), b = ipToInt(net);
    if (a == null || b == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    if (bits === 0) return true;
    const mask = bits === 32 ? 0xFFFFFFFF : (~((1 << (32 - bits)) - 1)) >>> 0;
    return ((a & mask) >>> 0) === ((b & mask) >>> 0);
  }
  if (rule.includes('*')) {
    const re = new RegExp('^' + rule.split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
    return re.test(ip);
  }
  return ip.toLowerCase() === rule.toLowerCase();
}
function blockedRuleFor (ip) {
  const cfg = readConfig().plexBlock;
  if (!cfg.enabled || !Array.isArray(cfg.ips)) return null;
  for (const rule of cfg.ips) if (ipMatches(ip, rule)) return rule;
  return null;
}
// Ask Plex to end a session, showing the custom message on the client.
async function plexTerminate (sessionId, reason) {
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token || !sessionId) return { ok: false, message: 'missing session or Plex config' };
  const url = normUrl(cfg.url) + '/status/sessions/terminate?sessionId=' + encodeURIComponent(sessionId)
            + '&reason=' + encodeURIComponent(String(reason || '').slice(0, 300));
  try {
    const up = await upstream(url, { headers: { 'X-Plex-Token': cfg.token, Accept: 'application/json' }, timeout: 20000 });
    if (up.status >= 400) return { ok: false, message: 'Plex HTTP ' + up.status };
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
}
// Plex stream-block events live in mediarr.db (last 5,000).
function logBlock (ev) { try { store.blocks.add(ev); } catch (e) { logError('plexblock', e.message, 'log'); } }
// Watch active sessions and end any coming from a blocked address.
let blockRecent = new Map();
async function enforcePlexBlocks () {
  const cfg = readConfig();
  if (!cfg.plexBlock.enabled || !cfg.plex.url || !cfg.plex.token) return { checked: 0, ended: 0 };
  let mc = {};
  try {
    const up = await upstream(normUrl(cfg.plex.url) + '/status/sessions', { headers: { 'X-Plex-Token': cfg.plex.token, Accept: 'application/json' }, timeout: 20000 });
    if (up.status >= 400) return { checked: 0, ended: 0, error: 'Plex HTTP ' + up.status };
    mc = (JSON.parse(up.body.toString('utf8') || '{}').MediaContainer) || {};
  } catch (e) { logError('plex:sessions', e.message, 'while checking for blocked streams'); return { checked: 0, ended: 0, error: e.message }; }
  const list = mc.Metadata || [];
  let ended = 0;
  for (const s of list) {
    const player = s.Player || {};
    const ip = player.address || player.remotePublicAddress || '';
    const rule = blockedRuleFor(ip);
    if (!rule) continue;
    const sid = (s.Session && s.Session.id) || player.machineIdentifier || s.sessionKey;
    if (!sid) continue;
    const key = String(sid);
    if (Date.now() - (blockRecent.get(key) || 0) < 20000) continue;   // don't spam the same session
    blockRecent.set(key, Date.now());
    const r = await plexTerminate(sid, cfg.plexBlock.message);
    const user = (s.User && s.User.title) || '';
    // full detail of what was attempted, so the log is useful after the fact
    const pad = n => String(n).padStart(2, '0');
    const item = s.type === 'episode'
      ? ((s.grandparentTitle || '') + (s.parentIndex != null && s.index != null ? ' — S' + pad(s.parentIndex) + 'E' + pad(s.index) : '') + (s.title ? ' · ' + s.title : ''))
      : ((s.title || '') + (s.year ? ' (' + s.year + ')' : ''));
    const deviceBits = [player.product, player.title, player.platform].filter(Boolean);
    const device = [...new Set(deviceBits)].join(' · ');
    logBlock({
      ts: Date.now(), ip, rule,
      user: user || 'unknown',
      userId: (s.User && s.User.id) || null,
      device: device || 'unknown device',
      platform: player.platform || '',
      player: player.title || '',
      product: player.product || '',
      item: item || '(unknown)',
      type: s.type || '',
      library: s.librarySectionTitle || '',
      remote: !!player.remotePublicAddress && player.remotePublicAddress !== player.address,
      publicIp: player.remotePublicAddress || '',
      ok: r.ok, error: r.ok ? '' : (r.message || '')
    });
    if (r.ok) { ended++; notify('blocked', '⛔ Stream blocked', (user || 'unknown') + ' from ' + ip + ' — ' + (s.grandparentTitle || s.title || ''), 'warn'); }
  }
  if (blockRecent.size > 200) { const now = Date.now(); for (const [k, t] of blockRecent) if (now - t > 120000) blockRecent.delete(k); }
  return { checked: list.length, ended };
}
setInterval(() => { enforcePlexBlocks().catch(() => {}); }, 15000).unref?.();
// Drop expired login tokens so the sessions map can't grow without bound on a long-running server.
setInterval(() => {
  const now = Date.now();
  sessions.prune(now);
  for (const [k, t] of recentPlays) if (now - t > 300000) recentPlays.delete(k);
  for (const [k, t] of blockRecent) if (now - t > 300000) blockRecent.delete(k);
}, 300000).unref?.();

async function plexSessions (withTech) {
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token) return { configured: false, count: 0, sessions: [] };
  try {
    const up = await upstream(normUrl(cfg.url) + '/status/sessions', { headers: { 'X-Plex-Token': cfg.token, 'Accept': 'application/json' } });
    if (up.status >= 400) return { configured: true, error: 'Plex HTTP ' + up.status, count: 0, sessions: [] };
    let mc = {};
    try { mc = (JSON.parse(up.body.toString() || '{}').MediaContainer) || {}; } catch (e) {}
    const sessions = (mc.Metadata || []).map(m => {
      const o = sanitizeSession(m);
      if (withTech) o.tech = sessionTech(m);        // admins only
      return o;
    });
    return { configured: true, count: sessions.length, sessions };
  } catch (e) {
    return { configured: true, error: e.message, count: 0, sessions: [] };
  }
}

/* ---------- health monitoring (background) ---------- */
// Current status + outage history, kept as one small document in mediarr.db.
let healthState = (function () {
  const h = store.kv.get('health', null);
  return (h && typeof h === 'object') ? { services: h.services || {}, events: Array.isArray(h.events) ? h.events : [] } : { services: {}, events: [] };
})();
function saveHealth () { try { store.kv.set('health', healthState); } catch (e) {} }

function monitoredTargets () {
  const c = readConfig(); const t = [];
  if (c.plex.url && c.plex.token)     t.push({ name: 'plex',   url: normUrl(c.plex.url) + '/identity',          headers: { 'X-Plex-Token': c.plex.token, 'Accept': 'application/json' } });
  if (c.radarr.url && c.radarr.apiKey) t.push({ name: 'radarr', url: normUrl(c.radarr.url) + '/api/v3/system/status', headers: { 'X-Api-Key': c.radarr.apiKey } });
  if (c.sonarr.url && c.sonarr.apiKey) t.push({ name: 'sonarr', url: normUrl(c.sonarr.url) + '/api/v3/system/status', headers: { 'X-Api-Key': c.sonarr.apiKey } });
  if (c.lidarr.url && c.lidarr.apiKey) t.push({ name: 'lidarr', url: normUrl(c.lidarr.url) + '/api/v1/system/status', headers: { 'X-Api-Key': c.lidarr.apiKey } });
  return t;
}
function recordStatus (name, up, meta) {
  const now = Date.now();
  const prev = healthState.services[name] || null;
  const prevUp = prev ? prev.up : null;
  if (prevUp !== up) {
    if (up === false) {
      healthState.events.unshift({ service: name, downAt: now, upAt: null });
      if (healthState.events.length > MAX_EVENTS) healthState.events.length = MAX_EVENTS;
      notify('serviceDown', '🔴 ' + name + ' is down', meta.error || 'Not responding', 'bad');
    } else if (up === true && prevUp === false) {
      const ev = healthState.events.find(e => e.service === name && e.upAt === null);
      if (ev) { ev.upAt = now; ev.durationMs = now - ev.downAt; }
      const mins = ev && ev.durationMs ? Math.round(ev.durationMs / 60000) : 0;
      notify('serviceDown', '🟢 ' + name + ' is back', mins ? ('Was down for about ' + (mins < 1 ? 'a minute' : mins + ' minutes')) : 'Recovered', 'good');
    }
  }
  healthState.services[name] = {
    up,
    since: (prevUp === up && prev) ? prev.since : now,
    lastChecked: now,
    version: meta.version || (prev && prev.version) || '',
    responseMs: meta.responseMs,
    error: meta.error || ''
  };
  saveHealth();
  try { realtimePush('health', { service: name, status: healthState.services[name] }); } catch (_) {}
}
async function checkOne (t) {
  const start = Date.now();
  let up = false, version = '', error = '';
  try {
    const r = await upstream(t.url, { headers: t.headers });
    if (r.status >= 200 && r.status < 400) {
      up = true;
      try { const j = JSON.parse(r.body.toString() || '{}'); version = j.version || (j.MediaContainer || {}).version || ''; } catch (e) {}
    } else { error = 'HTTP ' + r.status; }
  } catch (e) { error = e.message; }
  recordStatus(t.name, up, { version, responseMs: Date.now() - start, error });
}
async function runAllChecks () {
  const targets = monitoredTargets();
  // drop state for services no longer configured
  for (const k of Object.keys(healthState.services)) if (!targets.find(t => t.name === k)) delete healthState.services[k];
  await Promise.all(targets.map(checkOne));
}

/* ---------- proxy a request to an arr server or cinemeta ---------- */
/* Routes that change library state, run Arr commands, or can use stored service
   credentials. The UI only offers these to admins; the server enforces it too. */
const ADMIN_ONLY_ROUTES = new Set([
  'POST /api/command',
  'POST /api/update',
  'POST /api/tv/season-monitor',
  'POST /api/tv/episode-monitor',
  'POST /api/tv/missing/start',
  'POST /api/tv/missing/stop',
  'POST /api/test',
  'POST /api/music/scan',
  'GET /api/music/browse'
]);
/* Read-only Radarr/Sonarr endpoints a regular user's UI needs. Anything else (host
   config with the Arr API key, download clients, indexers, backups, logs…) is admin-only. */
const ARR_USER_READ_PATHS = /^\/api\/v[13]\/(?:(?:movie|series|artist|album)(?:\/\d+|\/lookup)?|calendar|rootfolder|qualityprofile|languageprofile|metadataprofile|tag|episode(?:\/\d+)?|queue)$/;
async function proxyArr (svc, subPath, req, res) {
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) return sendJSON(res, 400, { message: svc + ' is not configured yet' });
  const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : null;

  // An "add" is a POST to the movie/series collection endpoint.
  const cleanPath = subPath.split('?')[0];
  const isAdd = req.method === 'POST' &&
    ((svc === 'radarr' && cleanPath === '/api/v3/movie') || (svc === 'sonarr' && cleanPath === '/api/v3/series') ||
     (svc === 'lidarr' && (cleanPath === '/api/v1/artist' || cleanPath === '/api/v1/album')));

  const user = currentUser(req);
  // Regular users may only read (GET) and add (POST to the collection). No edits, monitor changes, commands, or deletes.
  if (user && user.role !== 'admin' && req.method !== 'GET' && !isAdd) {
    return sendJSON(res, 403, { message: 'Editing library options and monitoring is restricted to admins.' });
  }
  if (user && user.role !== 'admin' && req.method === 'GET' && !ARR_USER_READ_PATHS.test(cleanPath)) {
    return sendJSON(res, 403, { message: 'That ' + svc + ' endpoint is restricted to admins.' });
  }
  if (isAdd && user && !addAllowed(user, svc)) return sendJSON(res, 403, { message: addDeniedMessage(svc) });
  if (isAdd && user && user.role !== 'admin' && user.dailyLimit > 0) {
    const used = addsTodayCount(user.username);
    if (used >= user.dailyLimit) {
      return sendJSON(res, 429, { message: `Daily add limit reached (${used}/${user.dailyLimit}). Ask an admin to raise it or try again tomorrow.` });
    }
  }

  const target = normUrl(cfg.url) + subPath;
  try {
    const up = await upstream(target, {
      method: req.method,
      headers: { 'X-Api-Key': cfg.apiKey, 'Content-Type': 'application/json' },
      body
    });
    // log + count only successful adds
    if (isAdd && up.status >= 200 && up.status < 300 && user) {
      let title = '', year = '', createdItem = null;
      try { const b = JSON.parse(body || '{}'); title = b.title || ''; year = b.year || ''; } catch (e) {}
      try { createdItem = JSON.parse(up.body.toString('utf8') || '{}'); } catch (e) {}
      if (svc === 'lidarr') { try { const b = JSON.parse(body || '{}'); title = b.artistName || b.title || title; } catch (e) {} }
      logAdd({ ts: Date.now(), username: user.username, role: user.role, service: svc, type: svc === 'lidarr' ? (cleanPath.endsWith('/album') ? 'album' : 'artist') : (svc === 'radarr' ? 'movie' : 'series'), title, year, ip: clientIp(req) });
      let addBody = {}; try { addBody = JSON.parse(body || '{}'); } catch (_) {}
      const isAlbumAdd = svc === 'lidarr' && cleanPath.endsWith('/album');
      notify('added', (svc === 'radarr' ? '🎬 ' : svc === 'lidarr' ? '🎵 ' : '📺 ') + title + (year ? ' (' + year + ')' : ''), 'Added to ' + ARR_META[svc].label + ' by ' + user.username, 'good',
        { svc, item: isAlbumAdd ? Object.assign({}, addBody.artist || {}) : Object.assign({}, addBody, createdItem && createdItem.id ? createdItem : {}), album: isAlbumAdd ? Object.assign({}, addBody, createdItem || {}) : null });
      if (createdItem && createdItem.id && !(svc === 'lidarr' && cleanPath.endsWith('/album'))) upsertLibCacheItem(svc, createdItem);
      if (svc === 'lidarr') scheduleLibraryReconcile('lidarr', 1500);
      if (svc === 'sonarr') scheduleLibraryReconcile('sonarr', 1500);
      invalidateLive(svc);
      realtimePush('arr.added', { service: svc, title, year, user: user.username, id: createdItem && createdItem.id || null });   // force a fresh "already added?" check next time
    }
    sendBody(res, up.status, { 'Content-Type': up.headers['content-type'] || 'application/json' }, up.body);
  } catch (e) {
    sendJSON(res, 502, { message: 'Could not reach ' + svc + ': ' + e.message });
  }
}
async function proxyCinemeta (subPath, res) {
  try {
    const up = await upstream(CINEMETA + subPath, { headers: { 'Accept': 'application/json' } });
    sendBody(res, up.status, { 'Content-Type': 'application/json' }, up.body);
  } catch (e) {
    sendJSON(res, 502, { message: 'Cinemeta error: ' + e.message });
  }
}
async function proxyTmdb (subPath, res) {
  const key = readConfig().tmdb.apiKey;
  if (!key) return sendJSON(res, 400, { message: 'TMDB is not configured yet' });
  const sep = subPath.includes('?') ? '&' : '?';
  const target = TMDB + subPath + sep + 'api_key=' + encodeURIComponent(key);
  try {
    const up = await upstream(target, { headers: { 'Accept': 'application/json' } });
    sendBody(res, up.status, { 'Content-Type': 'application/json' }, up.body);
  } catch (e) {
    sendJSON(res, 502, { message: 'TMDB error: ' + e.message });
  }
}
/* ---------- IMDb ratings for TMDB titles (2.28): TMDB → IMDb id → Cinemeta's imdbRating, cached on disk ---------- */
const IMDB_FILE = path.join(DATA_DIR, 'imdb-ratings.json');
let imdbCache = null, imdbSaveTimer = null;
const imdbInflight = new Map();
function imdbCacheLoad () {
  if (imdbCache) return imdbCache;
  imdbCache = new Map();
  try { const j = JSON.parse(fs.readFileSync(IMDB_FILE, 'utf8')); for (const k of Object.keys(j || {})) imdbCache.set(k, j[k]); } catch (_) {}
  return imdbCache;
}
function imdbCacheSave () {
  clearTimeout(imdbSaveTimer);
  imdbSaveTimer = setTimeout(() => {
    const now = Date.now(), o = {};
    for (const [k, v] of imdbCache) if (v && v.exp > now) o[k] = v;
    try { fs.writeFileSync(IMDB_FILE + '.tmp', JSON.stringify(o)); fs.renameSync(IMDB_FILE + '.tmp', IMDB_FILE); } catch (e) { console.log('  imdb ratings: ' + e.message); }
  }, 3000);
  if (imdbSaveTimer.unref) imdbSaveTimer.unref();
}
async function imdbRatingOf (type, id) {
  const key = type + ':' + id, cache = imdbCacheLoad(), hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit;
  if (imdbInflight.has(key)) return imdbInflight.get(key);
  const job = (async () => {
    const ext = await tmdbJson('/' + type + '/' + id + '/external_ids');
    if (!ext) return null;                                  // TMDB didn't answer: don't remember anything
    const imdb = /^tt\d+$/.test(String(ext.imdb_id || '')) ? ext.imdb_id : '';
    let rating = null;
    if (imdb) {
      try {
        const up = await upstream(CINEMETA + '/meta/' + (type === 'tv' ? 'series' : 'movie') + '/' + imdb + '.json', { headers: { Accept: 'application/json' }, timeout: 15000 });
        if (up.status >= 400) return null;
        const m = (JSON.parse(up.body.toString('utf8')) || {}).meta || {};
        const r = parseFloat(m.imdbRating);
        if (r > 0 && r <= 10) rating = Math.round(r * 10) / 10;
      } catch (_) { return null; }
    }
    // scores move slowly: keep a rating for a week, "no rating" for two days
    const v = { imdb, rating, exp: Date.now() + (rating != null ? 7 : 2) * 86400000 };
    cache.set(key, v); imdbCacheSave();
    return v;
  })().finally(() => imdbInflight.delete(key));
  imdbInflight.set(key, job);
  return job;
}
async function imdbRatings (keys) {
  const out = {}, list = keys.slice();
  const worker = async () => { while (list.length) { const k = list.shift(); const [t, id] = k.split(':'); const v = await imdbRatingOf(t, id).catch(() => null); out[k] = v ? { imdb: v.imdb || null, rating: v.rating } : null; } };
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker));
  return out;
}

async function plexScan (res) {
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token) return sendJSON(res, 400, { message: 'Plex is not configured yet' });
  const base = normUrl(cfg.url);
  const headers = { 'X-Plex-Token': cfg.token, 'Accept': 'application/json' };
  try {
    const list = await upstream(base + '/library/sections', { headers });
    if (list.status === 401) return sendJSON(res, 502, { message: 'Unauthorized — check the Plex token' });
    if (list.status >= 400) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + list.status });
    let dirs = [];
    try { dirs = (JSON.parse(list.body.toString('utf8')).MediaContainer || {}).Directory || []; } catch (e) {}
    if (!dirs.length) return sendJSON(res, 200, { scanned: 0, sections: [], message: 'No Plex libraries found to scan.' });
    const sections = [];
    for (const d of dirs) {
      try { await upstream(base + '/library/sections/' + encodeURIComponent(d.key) + '/refresh', { headers }); sections.push(d.title || ('Section ' + d.key)); }
      catch (e) { /* skip a single failed section, keep going */ }
    }
    return sendJSON(res, 200, { scanned: sections.length, sections });
  } catch (e) {
    return sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message });
  }
}

async function proxyPlex (subPath, res) {
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token) return sendJSON(res, 400, { message: 'Plex is not configured yet' });
  const target = normUrl(cfg.url) + subPath;
  try {
    const up = await upstream(target, { headers: { 'X-Plex-Token': cfg.token, 'Accept': 'application/json' } });
    sendBody(res, up.status, { 'Content-Type': up.headers['content-type'] || 'application/json' }, up.body);
  } catch (e) {
    sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message });
  }
}

/* ---------- WebDAV (browse a folder, download files against the daily limit) ---------- */
const VIDEO_EXT = ['mkv','mp4','avi','mov','m4v','wmv','flv','webm','mpg','mpeg','ts','m2ts','vob','ogv','3gp','divx','mts','m2v','mpv','rmvb','rm','asf','f4v','mxf','iso','m4p','ogm','dv','amv','svq','qt','yuv','mp2','mpe','3g2'];
/* ---------- local folder source (alternative to WebDAV) ---------- */
function isLocalSource () { const c = readConfig().webdav; return c.source === 'local' && !!c.localPath; }
// Resolve a browse path inside the configured folder — never above it.
function localTarget (rel) {
  const cfg = readConfig().webdav;
  const root = path.resolve(cfg.localPath || '');
  if (!root) return null;
  const segs = safeSegments(cfg.folder).concat(safeSegments(rel));
  const full = path.resolve(root, segs.join(path.sep));
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (full !== root && !full.startsWith(rootWithSep)) return null;   // escape attempt
  return full;
}
// Files that aren't listed as playable videos, and why: a broken link (common with
// debrid/rclone setups whose mount isn't inside the MEDIARR container), no permission,
// an unfinished download, or simply not a video (subtitles, .nfo, artwork).
function hiddenSummary (hidden, isAdmin) {
  const reasons = {};
  for (const h of hidden) reasons[h.reason] = (reasons[h.reason] || 0) + 1;
  return {
    count: hidden.length, reasons,
    // problems are listed by name; ordinary non-video files only as a count
    items: hidden.filter(h => h.reason !== 'not-video').slice(0, 50).map(h => isAdmin ? h : { name: h.name, reason: h.reason }),
    other: hidden.filter(h => h.reason === 'not-video').slice(0, 12).map(h => h.name)
  };
}
const PARTIAL_EXT = new Set(['part', 'partial', 'crdownload', 'tmp', '!qb', 'download', 'aria2']);
function localList (rel, res, me) {
  const dir = localTarget(rel);
  if (!dir) return sendJSON(res, 400, { message: 'Local folder is not configured' });
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) {
    if (e.code === 'ENOENT') return sendJSON(res, 502, { message: 'Folder not found: ' + dir });
    if (e.code === 'EACCES') return sendJSON(res, 502, { message: 'Permission denied reading ' + dir + ' — check the folder is readable by the MEDIARR user' });
    logError('downloads', e.message, 'reading ' + dir);
    return sendJSON(res, 502, { message: 'Could not read folder: ' + e.message });
  }
  const folders = [], files = [], hidden = [];
  for (const ent of entries) {
    const name = ent.name;
    if (name.startsWith('.')) continue;
    const full = path.join(dir, name);
    const ext = (name.split('.').pop() || '').toLowerCase();
    try {
      // follow symlinks so linked folders/files behave like real ones
      let isDir = ent.isDirectory(), isFile = ent.isFile();
      if (ent.isSymbolicLink()) {
        let st2;
        try { st2 = fs.statSync(full); }
        catch (e) {
          let target = ''; try { target = fs.readlinkSync(full); } catch (_) {}
          hidden.push({ name, reason: e.code === 'EACCES' ? 'no-permission' : 'broken-link', target, video: VIDEO_EXT.includes(ext) });
          continue;
        }
        isDir = st2.isDirectory(); isFile = st2.isFile();
      }
      if (isDir) { folders.push({ name }); continue; }
      if (!isFile) continue;
      if (!VIDEO_EXT.includes(ext)) { hidden.push({ name, reason: PARTIAL_EXT.has(ext) ? 'incomplete' : 'not-video' }); continue; }   // same as WebDAV: only list playable videos
      const st = fs.statSync(full);
      try { fs.accessSync(full, fs.constants.R_OK); } catch (_) { hidden.push({ name, reason: 'no-permission', video: true }); continue; }
      files.push({ name, size: st.size });
    } catch (e) { hidden.push({ name, reason: e.code === 'EACCES' ? 'no-permission' : 'unreadable', video: VIDEO_EXT.includes(ext) }); }
  }
  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));
  hidden.sort((a, b) => a.name.localeCompare(b.name));
  sendJSON(res, 200, { path: safeSegments(rel).join('/'), folders, files, hidden: hiddenSummary(hidden, me && me.role === 'admin'), source: 'local' });
}
function localSendFile (rel, req, res, asAttachment) {
  const file = localTarget(rel);
  if (!file) { res.writeHead(400); return res.end('Bad path'); }
  let st;
  try { st = fs.statSync(file); } catch (e) { res.writeHead(404); return res.end('Not found'); }
  if (!st.isFile()) { res.writeHead(404); return res.end('Not found'); }
  const name = path.basename(file);
  const ext = (name.split('.').pop() || '').toLowerCase();
  const type = VIDEO_MIME[ext] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  if (asAttachment) headers['Content-Disposition'] = 'attachment; filename="' + name.replace(/[\r\n"]/g, '') + '"';
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (isNaN(start) || start < 0) start = 0;
      if (isNaN(end) || end >= st.size) end = st.size - 1;
      if (start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
      if (req.method === 'HEAD') return res.end();
      const rs = fs.createReadStream(file, { start, end });
      rs.on('error', () => res.end()); return rs.pipe(res);
    }
  }
  headers['Content-Length'] = st.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  const rs = fs.createReadStream(file);
  rs.on('error', () => res.end());
  rs.pipe(res);
}

// What ffmpeg/ffprobe should read: a local file path, or an authenticated WebDAV URL.
function mediaInput (cfg, rel) {
  if (isLocalSource()) return localTarget(rel);
  try {
    const du = new URL(webdavTarget(cfg, rel));
    if (cfg.username) { du.username = encodeURIComponent(cfg.username); du.password = encodeURIComponent(cfg.password || ''); }
    return du.toString();
  } catch (e) { return null; }
}
function webdavAuthHeader (cfg) { return 'Basic ' + Buffer.from((cfg.username || '') + ':' + (cfg.password || '')).toString('base64'); }
// Strict percent-encoding: also ( ) ! ' * — WebDAV servers spell them %28 %29 …, and some
// redirect a raw "(" to that spelling, which used to make such folders look empty.
const encSeg = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function encodePath (p) { return p.split('/').map(encSeg).join('/'); }
// turn a user-supplied relative path into safe segments (no traversal)
function safeSegments (rel) {
  return String(rel || '').split('/').map(s => s.trim()).filter(s => s && s !== '.' && s !== '..');
}
function webdavTarget (cfg, rel) {
  const base = normUrl(cfg.url);
  const folderSegs = safeSegments(cfg.folder);
  const relSegs = safeSegments(rel);
  const all = folderSegs.concat(relSegs);
  return base + (all.length ? '/' + encodePath(all.join('/')) : '/');
}
function parsePropfind (xml) {
  const out = [];
  const blocks = xml.match(/<(?:\w+:)?response[\s>][\s\S]*?<\/(?:\w+:)?response>/gi) || [];
  for (const b of blocks) {
    const hrefM = b.match(/<(?:\w+:)?href[^>]*>([\s\S]*?)<\/(?:\w+:)?href>/i);
    if (!hrefM) continue;
    let href = xmlText(hrefM[1]).trim();
    let pathname = href;
    try { pathname = new URL(href, 'http://x').pathname; } catch (e) {}
    let decoded; try { decoded = decodeURIComponent(pathname); } catch (e) { decoded = pathname; }
    const isDir = /<(?:\w+:)?collection\b/i.test(b);
    const name = decoded.replace(/\/+$/, '').split('/').pop() || '';
    const lenM = b.match(/<(?:\w+:)?getcontentlength[^>]*>(\d+)<\/(?:\w+:)?getcontentlength>/i);
    const ctM  = b.match(/<(?:\w+:)?getcontenttype[^>]*>([\s\S]*?)<\/(?:\w+:)?getcontenttype>/i);
    const modM = b.match(/<(?:\w+:)?getlastmodified[^>]*>([\s\S]*?)<\/(?:\w+:)?getlastmodified>/i);
    out.push({ name, isDir, path: decoded.replace(/\/+$/, ''), size: lenM ? Number(lenM[1]) : 0, ctype: ctM ? xmlText(ctM[1]).trim() : '', mtime: modM ? (Date.parse(xmlText(modM[1]).trim()) || 0) : 0 });
  }
  return out;
}
// XML text: CDATA and character entities ("Tom &amp; Jerry", "&#40;")
function xmlText (s) {
  s = String(s || '').replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
    const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    try { return String.fromCodePoint(n); } catch (_) { return m; }
  });
}
// Everything in a WebDAV folder, unfiltered: [{ name, isDir, size, ctype, mtime }]. Used by the Downloads page and the FTP server.
async function webdavEntries (rel) {
  const cfg = readConfig().webdav;
  if (!cfg.url || !cfg.username) throw new Error('WebDAV is not configured yet');
  let target = webdavTarget(cfg, rel);
  if (!target.endsWith('/')) target += '/';
  let up;
  // some servers answer a folder request with a redirect (to their own spelling of the
  // address, or to add a slash): follow it on the same server
  for (let hop = 0; hop < 4; hop++) {
    try {
      up = await upstream(target, {
        method: 'PROPFIND',
        headers: { Authorization: webdavAuthHeader(cfg), Depth: '1', 'Content-Type': 'application/xml', Accept: 'application/xml' }
      });
    } catch (e) { throw new Error('Could not reach WebDAV: ' + e.message); }
    if ([301, 302, 307, 308].includes(up.status) && up.headers.location) {
      const next = new URL(up.headers.location, target);
      if (next.origin !== new URL(target).origin) throw new Error('The WebDAV server redirected this folder to another server (' + next.origin + '). Use that address in Settings.');
      target = next.toString(); continue;
    }
    break;
  }
  if (up.status === 401) throw new Error('WebDAV unauthorized — check username/password');
  if (up.status === 404) throw new Error('Folder not found on the WebDAV server');
  if (up.status >= 300)  throw new Error('WebDAV returned HTTP ' + up.status);
  const xml = up.body.toString('utf8');
  const entries = parsePropfind(xml);
  if (!entries.length) {
    logError('downloads', 'WebDAV listing could not be read', 'HTTP ' + up.status + ' ' + String(up.headers['content-type'] || '') + ' ' + xml.slice(0, 200));
    throw new Error('The WebDAV server answered (HTTP ' + up.status + '), but not with a folder listing MEDIARR can read. Check the WebDAV address in Settings.');
  }
  // drop the folder itself (the depth-0 self entry): match it by path, fall back to the old name rule
  let selfPath = ''; try { selfPath = decodeURIComponent(new URL(target).pathname).replace(/\/+$/, ''); } catch (_) {}
  const reqSegs = safeSegments(cfg.folder).concat(safeSegments(rel));
  const selfName = reqSegs.length ? reqSegs[reqSegs.length - 1] : '';
  let selfIdx = entries.findIndex(e => selfPath && e.path === selfPath);
  if (selfIdx < 0) selfIdx = entries.findIndex(e => e.isDir && (e.name === selfName || e.name === ''));
  if (selfIdx >= 0) entries.splice(selfIdx, 1);
  return entries;
}
async function webdavList (rel, res, me) {
  if (isLocalSource()) return localList(rel, res, me);
  const cfg = readConfig().webdav;
  if (!cfg.url || !cfg.username) return sendJSON(res, 400, { message: 'WebDAV is not configured yet' });
  try {
    const entries = await webdavEntries(rel);
    const folders = entries.filter(e => e.isDir).map(e => ({ name: e.name }));
    const isVideo = e => VIDEO_EXT.includes((e.name.split('.').pop() || '').toLowerCase()) || /^video\//i.test(e.ctype);
    const files = entries.filter(e => !e.isDir && isVideo(e)).map(e => ({ name: e.name, size: e.size }));
    const hidden = entries.filter(e => !e.isDir && !isVideo(e)).map(e => ({ name: e.name, reason: PARTIAL_EXT.has((e.name.split('.').pop() || '').toLowerCase()) ? 'incomplete' : 'not-video' }));
    folders.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    return sendJSON(res, 200, { path: safeSegments(rel).join('/'), folders, files, hidden: hiddenSummary(hidden, me && me.role === 'admin'), source: 'webdav' });
  } catch (e) {
    return sendJSON(res, 502, { message: e.message });
  }
}
// Open a WebDAV file for reading from a byte position; resolves to a readable stream.
function webdavOpen (rel, start) {
  const cfg = readConfig().webdav;
  return new Promise((resolve, reject) => {
    const go = (u, hops) => {
      const headers = { Authorization: webdavAuthHeader(cfg) };
      if (start > 0) headers.Range = 'bytes=' + start + '-';
      const rq = (u.protocol === 'https:' ? https : http).request(u, { method: 'GET', headers, timeout: 30000 }, up => {
        if ([301, 302, 303, 307, 308].includes(up.statusCode) && up.headers.location && hops < 3) {
          up.resume();
          let next; try { next = new URL(up.headers.location, u); } catch (_) { next = null; }
          if (next && next.origin === u.origin) return go(next, hops + 1);
        }
        if (up.statusCode !== 200 && up.statusCode !== 206) { up.resume(); return reject(new Error('WebDAV returned HTTP ' + up.statusCode)); }
        if (!(start > 0) || up.statusCode === 206) return resolve(up);
        // the server ignored the position: read past it
        let skip = start;
        const cut = new (require('stream').Transform)({ transform (chunk, _enc, cb) {
          if (skip >= chunk.length) { skip -= chunk.length; return cb(); }
          const out = skip ? chunk.subarray(skip) : chunk; skip = 0; cb(null, out);
        } });
        up.on('error', e => cut.destroy(e)); cut.on('close', () => up.destroy());
        resolve(up.pipe(cut));
      });
      rq.on('timeout', () => rq.destroy(new Error('Connection timed out')));
      rq.on('error', reject);
      rq.end();
    };
    try { go(new URL(webdavTarget(cfg, rel)), 0); } catch (e) { reject(e); }
  });
}
// Per-user daily limit (admins / dailyLimit 0 are unlimited). Answers the request and returns true when it's used up.
function downloadLimitReached (user, res) {
  if (!user || user.role === 'admin' || !(user.dailyLimit > 0)) return false;
  const used = addsTodayCount(user.username);
  if (used < user.dailyLimit) return false;
  res.writeHead(429, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ message: `Daily limit reached (${used}/${user.dailyLimit}). Ask an admin to raise it or try again tomorrow.` }));
  return true;
}
const countedDownloads = new Map();    // user|file -> when it was counted: continuing an interrupted download is free
// stream a file from WebDAV (or the local folder) to the browser as a download
function webdavDownload (rel, res, user, isHead, req) {
  if (isLocalSource()) {
    const f = localTarget(rel);
    if (!f) { res.writeHead(400); return res.end('Bad path'); }
    let isFile = false; try { isFile = fs.statSync(f).isFile(); } catch (e) {}
    if (user && isFile) {
      const key = user.username + '|' + f, seen = countedDownloads.get(key);
      const more = /^bytes=0*[1-9]/.test(String(req.headers.range || '')) && seen && Date.now() - seen < 12 * 3600000;
      if (!more) {
        if (downloadLimitReached(user, res)) return;
        if (!isHead) {                 // the button asks with HEAD first: only the download itself counts
          countedDownloads.set(key, Date.now());
          if (countedDownloads.size > 5000) for (const [k, t] of countedDownloads) if (Date.now() - t > 12 * 3600000) countedDownloads.delete(k);
          logAdd({ ts: Date.now(), username: user.username, role: user.role, service: 'webdav', type: 'download', title: path.basename(f), year: '', ip: clientIp(req) });
        }
      }
    }
    return localSendFile(rel, req, res, true);
  }
  const cfg = readConfig().webdav;
  if (!cfg.url || !cfg.username) { res.writeHead(400); return res.end('WebDAV is not configured'); }
  const segs = safeSegments(rel);
  if (!segs.length) { res.writeHead(400); return res.end('No file specified'); }
  if (downloadLimitReached(user, res)) return;
  const filename = segs[segs.length - 1];
  if (isHead) { res.writeHead(200); return res.end(); }   // preflight: quota ok
  const mode = wmode(cfg.mode);

  // REDIRECT / EMBED: count it, then send the browser straight to the WebDAV server (MEDIARR never relays the bytes).
  if (mode !== 'proxy') {
    let loc;
    try {
      const du = new URL(webdavTarget(cfg, rel));
      if (mode === 'embed' && cfg.username) { du.username = encodeURIComponent(cfg.username); du.password = encodeURIComponent(cfg.password || ''); }
      // mode 'redirect': no credentials in the URL — the browser authenticates to WebDAV itself (native login prompt, cached per session)
      loc = du.toString();
    } catch (e) { res.writeHead(400); return res.end('Bad path'); }
    if (user) logAdd({ ts: Date.now(), username: user.username, role: user.role, service: 'webdav', type: 'download', title: filename, year: '', ip: clientIp(req) });
    res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store' });
    return res.end();
  }

  // PROXY mode: stream the file through MEDIARR.
  const target = webdavTarget(cfg, rel);
  let u; try { u = new URL(target); } catch (e) { res.writeHead(400); return res.end('Bad path'); }
  const lib = u.protocol === 'https:' ? https : http;
  const rq = lib.request({ method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, headers: { Authorization: webdavAuthHeader(cfg) }, timeout: 30000 }, up => {
    if (up.statusCode >= 400) { up.resume(); res.writeHead(502, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ message: 'WebDAV returned HTTP ' + up.statusCode })); }
    // count this download against the user's daily total
    if (user) logAdd({ ts: Date.now(), username: user.username, role: user.role, service: 'webdav', type: 'download', title: filename, year: '', ip: clientIp(req) });
    const h = { 'Content-Type': up.headers['content-type'] || 'application/octet-stream', 'Content-Disposition': 'attachment; filename="' + filename.replace(/[\r\n"]/g, '') + '"' };
    if (up.headers['content-length']) h['Content-Length'] = up.headers['content-length'];
    res.writeHead(200, h);
    up.pipe(res);
  });
  rq.on('error', err => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'WebDAV error: ' + err.message })); } else { res.end(); } });
  rq.on('timeout', () => rq.destroy(new Error('Connection timed out')));
  rq.end();
}
const VIDEO_MIME = { mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', ogv:'video/ogg', mov:'video/quicktime', mkv:'video/x-matroska', avi:'video/x-msvideo', ts:'video/mp2t', m2ts:'video/mp2t', mpg:'video/mpeg', mpeg:'video/mpeg', wmv:'video/x-ms-wmv', flv:'video/x-flv', '3gp':'video/3gpp' };
// Stream a video for in-browser playback. Always proxies (so the <video> element is authenticated)
// and forwards Range requests so seeking works. Does NOT count against the daily limit (it's a preview, not a kept download).
function webdavStream (rel, req, res, streamOpts) {
  streamOpts = streamOpts || {};
  const cfg = readConfig().webdav;
  const local = isLocalSource();
  if (!local && (!cfg.url || !cfg.username)) { res.writeHead(400); return res.end('WebDAV is not configured'); }
  const segs = safeSegments(rel);
  if (!segs.length) { res.writeHead(400); return res.end('No file specified'); }
  const name = segs[segs.length - 1];
  if (!req.headers.range || /^bytes=0-/.test(req.headers.range)) logPlayOnce(currentUser(req), rel, req);   // log at playback start, not every seek
  let q = {}; try { q = new URL(req.url, 'http://x').searchParams; } catch (e) { q = new URLSearchParams(); }
  const aidx = q.get('aidx');
  const wantTranscode = !streamOpts.forceDirect && ((q.get('transcode') === '1') || (q.get('vc') === '1') || (aidx != null && aidx !== '') || cfg.transcode);
  if (wantTranscode && FFMPEG) return webdavTranscode(cfg, rel, name, { ac: q.get('ac'), vc: q.get('vc'), aidx }, req, res);
  if (local) return localSendFile(rel, req, res, false);   // direct play straight off disk (range-seekable)
  let u; try { u = new URL(webdavTarget(cfg, rel)); } catch (e) { res.writeHead(400); return res.end('Bad path'); }
  const headers = { Authorization: webdavAuthHeader(cfg) };
  if (req.headers.range) headers.Range = req.headers.range;   // forward range for seeking
  const origin = u.origin;
  const fetchFrom = (u, hops) => {
  const lib = u.protocol === 'https:' ? https : http;
  const rq = lib.request({ method: req.method === 'HEAD' ? 'HEAD' : 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, headers, timeout: 30000 }, up => {
    // follow a redirect on the same server (some servers re-spell the address)
    if ([301, 302, 303, 307, 308].includes(up.statusCode) && up.headers.location && hops < 3) {
      up.resume();
      let next; try { next = new URL(up.headers.location, u); } catch (_) { next = null; }
      if (next && next.origin === origin) return fetchFrom(next, hops + 1);
    }
    if (up.statusCode >= 300) { up.resume(); res.writeHead(up.statusCode === 404 ? 404 : 502, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ message: 'WebDAV returned HTTP ' + up.statusCode })); }
    const ext = (name.split('.').pop() || '').toLowerCase();
    const h = {
      'Content-Type': up.headers['content-type'] || VIDEO_MIME[ext] || 'application/octet-stream',
      'Accept-Ranges': up.headers['accept-ranges'] || 'bytes',
      'Cache-Control': 'no-store'
    };
    if (up.headers['content-length']) h['Content-Length'] = up.headers['content-length'];
    if (up.headers['content-range'])  h['Content-Range']  = up.headers['content-range'];
    res.writeHead(up.statusCode, h);   // 200 (full) or 206 (partial)
    if (req.method === 'HEAD') { up.resume(); return res.end(); }
    up.pipe(res);
  });
  rq.on('error', err => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'WebDAV error: ' + err.message })); } else { res.end(); } });
  rq.on('timeout', () => rq.destroy(new Error('Connection timed out')));
  req.on('close', () => rq.destroy());   // stop pulling from WebDAV if the player disconnects
  rq.end();
  };
  fetchFrom(u, 0);
}
/* ---------- TV casting: Google Cast media URLs + DLNA/UPnP fallback ---------- */
const CAST_TTL_MS = 6 * 3600 * 1000;
function castXml (v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function castXmlText (xml, tag) {
  const m = String(xml || '').match(new RegExp('<(?:\\w+:)?' + tag + '[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?' + tag + '>', 'i'));
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim() : '';
}
function castBaseUrl (req) {
  const forced = String(process.env.MEDIARR_CAST_URL || '').trim().replace(/\/+$/, '');
  return forced || requestBaseUrl(req);
}
function castMime (rel) {
  const ext = (String(rel || '').split('.').pop() || '').toLowerCase();
  return VIDEO_MIME[ext] || 'application/octet-stream';
}
function castIssueToken (data) {
  const token = crypto.randomBytes(24).toString('hex');
  castTokens.set(token, Object.assign({ createdAt: Date.now(), expires: Date.now() + CAST_TTL_MS }, data || {}));
  return token;
}
function castTokenInfo (token) {
  const s = castTokens.get(String(token || ''));
  if (!s || s.expires <= Date.now()) { if (s) castTokens.delete(String(token || '')); return null; }
  return s;
}
function castCors (req, res) {
  const origin = String(req.headers.origin || '').trim();
  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
  else res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range,Content-Type,Accept-Encoding');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type,Content-Length,Content-Range,Accept-Ranges,transferMode.dlna.org,contentFeatures.dlna.org');
}
function castDlnaHeaders (res) {
  res.setHeader('transferMode.dlna.org', 'Streaming');
  res.setHeader('contentFeatures.dlna.org', 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000');
}
function castOpenMedia (token, req, res) {
  const s = castTokenInfo(token);
  if (!s || s.kind !== 'direct' || !s.path) { res.writeHead(404); return res.end('Cast session expired'); }
  castCors(req, res); castDlnaHeaders(res);
  return webdavStream(s.path, req, res, { forceDirect: true });
}
function castOpenHls (token, file, req, res) {
  const s = castTokenInfo(token);
  if (!s || s.kind !== 'hls' || !s.sid || !hlsSessions.has(s.sid)) { res.writeHead(404); return res.end('Cast session expired'); }
  castCors(req, res);
  return webdavHlsFile(s.sid, file, res);
}
function castSessionResponse (req, me, body) {
  body = body || {};
  const kind = body.kind === 'hls' ? 'hls' : 'direct';
  const rel = safeSegments(body.path).join('/');
  if (!rel) throw new Error('No media path was supplied');
  let sid = '';
  if (kind === 'hls') {
    sid = String(body.sid || '').replace(/[^A-Za-z0-9]/g, '');
    const hs = hlsSessions.get(sid);
    if (!hs) throw new Error('The HLS playback session expired');
    if (hs.user && hs.user !== me.username) throw new Error('That HLS session belongs to another user');
  }
  const token = castIssueToken({ kind, path: rel, sid, user: me.username, title: String(body.title || path.basename(rel)).slice(0, 240) });
  const base = castBaseUrl(req);
  const url = kind === 'hls'
    ? base + '/api/cast/hls/' + token + '/index.m3u8'
    : base + '/api/cast/media/' + token;
  return { token, url, kind, contentType: kind === 'hls' ? 'application/x-mpegurl' : castMime(rel), expiresAt: Date.now() + CAST_TTL_MS,
    baseUrl: base, localOnlyWarning: /:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(base) };
}
function ssdpHeaders (buf) {
  const out = {};
  String(buf || '').split(/\r?\n/).slice(1).forEach(line => { const i = line.indexOf(':'); if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); });
  return out;
}
async function dlnaDescribe (location, sourceIp) {
  let loc;
  try { loc = new URL(location); } catch (_) { return null; }
  if (!/^https?:$/.test(loc.protocol) || loc.hostname !== sourceIp) return null; // do not turn SSDP into an arbitrary server-side fetch primitive
  let up;
  try { up = await upstream(loc.toString(), { timeout: 3500, headers: { 'User-Agent': 'MEDIARR/' + APP_VERSION + ' UPnP/1.1' } }); } catch (_) { return null; }
  if (up.status < 200 || up.status >= 300 || up.body.length > 2 * 1024 * 1024) return null;
  const xml = up.body.toString('utf8');
  const blocks = xml.match(/<(?:\w+:)?service\b[^>]*>[\s\S]*?<\/(?:\w+:)?service>/gi) || [];
  let service = null;
  for (const b of blocks) {
    if (/urn:schemas-upnp-org:service:AVTransport:\d+/i.test(b)) { service = b; break; }
  }
  if (!service) return null;
  const control = castXmlText(service, 'controlURL');
  if (!control) return null;
  let controlUrl;
  try { controlUrl = new URL(control, loc).toString(); } catch (_) { return null; }
  try { if (new URL(controlUrl).hostname !== sourceIp) return null; } catch (_) { return null; }
  const friendlyName = castXmlText(xml, 'friendlyName') || castXmlText(xml, 'modelName') || ('TV ' + sourceIp);
  const model = castXmlText(xml, 'modelName');
  const manufacturer = castXmlText(xml, 'manufacturer');
  const id = crypto.createHash('sha256').update(controlUrl).digest('hex').slice(0, 20);
  const d = { id, name: friendlyName.slice(0, 120), model: model.slice(0, 120), manufacturer: manufacturer.slice(0, 120), address: sourceIp, controlUrl, expires: Date.now() + 10 * 60 * 1000 };
  dlnaDevices.set(id, d);
  return { id: d.id, name: d.name, model: d.model, manufacturer: d.manufacturer, address: d.address };
}
function discoverDlnaDevices () {
  return new Promise(resolve => {
    const found = new Map();
    let done = false, sock;
    const finish = () => {
      if (done) return; done = true;
      try { sock && sock.close(); } catch (_) {}
      const jobs = [...found.values()].slice(0, 32).map(x => dlnaDescribe(x.location, x.address));
      Promise.all(jobs).then(list => resolve(list.filter(Boolean).sort((a,b) => a.name.localeCompare(b.name)))).catch(() => resolve([]));
    };
    try { sock = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch (_) { return resolve([]); }
    sock.on('error', finish);
    sock.on('message', (msg, rinfo) => {
      const h = ssdpHeaders(msg), location = h.location || '';
      if (!location || !rinfo || !rinfo.address) return;
      try {
        const lu = new URL(location);
        if (!/^https?:$/.test(lu.protocol) || lu.hostname !== rinfo.address) return;
        found.set(rinfo.address + '|' + location, { location, address: rinfo.address });
      } catch (_) {}
    });
    sock.bind(0, () => {
      try {
        sock.setMulticastTTL(2);
        const send = st => {
          const q = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ' + st + '\r\n\r\n');
          sock.send(q, 1900, '239.255.255.250', () => {});
        };
        send('urn:schemas-upnp-org:device:MediaRenderer:1');
        send('urn:schemas-upnp-org:service:AVTransport:1');
        setTimeout(() => { try { send('ssdp:all'); } catch (_) {} }, 250);
      } catch (_) { return finish(); }
      setTimeout(finish, 2200);
    });
  });
}
async function dlnaSoap (device, action, inner) {
  const service = 'urn:schemas-upnp-org:service:AVTransport:1';
  const body = '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    '<u:' + action + ' xmlns:u="' + service + '">' + inner + '</u:' + action + '></s:Body></s:Envelope>';
  const up = await upstream(device.controlUrl, { method: 'POST', timeout: 6000, headers: {
    'Content-Type': 'text/xml; charset="utf-8"', 'SOAPAction': '"' + service + '#' + action + '"',
    'Content-Length': Buffer.byteLength(body), 'User-Agent': 'MEDIARR/' + APP_VERSION + ' UPnP/1.1 DLNADOC/1.50'
  }, body });
  if (up.status < 200 || up.status >= 300) throw new Error(action + ' returned HTTP ' + up.status);
  return up;
}
async function dlnaPlay (deviceId, mediaUrl, title, mime) {
  const d = dlnaDevices.get(String(deviceId || ''));
  if (!d || d.expires <= Date.now()) throw new Error('TV discovery expired. Search for TVs again.');
  const safeUrl = castXml(mediaUrl), safeTitle = castXml(title || 'MEDIARR');
  const didl = '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dc="http://purl.org/dc/elements/1.1/"><item id="mediarr" parentID="0" restricted="0"><dc:title>' +
    safeTitle + '</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:' + castXml(mime || 'video/mp4') +
    ':DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000">' + safeUrl + '</res></item></DIDL-Lite>';
  try { await dlnaSoap(d, 'Stop', '<InstanceID>0</InstanceID>'); } catch (_) {}
  await dlnaSoap(d, 'SetAVTransportURI', '<InstanceID>0</InstanceID><CurrentURI>' + safeUrl + '</CurrentURI><CurrentURIMetaData>' + castXml(didl) + '</CurrentURIMetaData>');
  await dlnaSoap(d, 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>');
  return { ok: true, device: { id: d.id, name: d.name, model: d.model, address: d.address } };
}

// Transcode on the fly so incompatible files play in the browser. Probes the source first and re-encodes
// only what the browser can't handle: video → H.264 (HEVC/H.265, MPEG-2, VC-1, 10-bit Hi10P, …) and/or
// audio → AAC (AC3/E-AC3/DTS/TrueHD, multichannel). Compatible streams are copied to save CPU.
// opts: { ac:'2' downmix audio to stereo, vc:'1' force video re-encode }. Live transcode — seeking is limited.
const VIDEO_OK = ['h264', 'vp8', 'vp9', 'av1'];
const AUDIO_OK = ['aac', 'mp3'];
/* One ffprobe per file, shared and cached.
   The player asks for the playback plan and the track list at the same time, and a
   file is usually played more than once. Both now read one probe result, kept for 6h
   (local files are re-probed if size/mtime change). Over WebDAV this saves a network
   read of the file header and up to 12s on every start. */
const PROBE_TTL_MS = 6 * 3600 * 1000, PROBE_MAX = 400;
const _probeCache = new Map();   // key -> { at, json }   (Map order = LRU)
const _probeInflight = new Map();
function probeKey (inputUrl) {
  if (/^https?:\/\//i.test(inputUrl)) return inputUrl;
  try { const st = fs.statSync(inputUrl); return inputUrl + '|' + st.size + '|' + st.mtimeMs; } catch (e) { return inputUrl; }
}
function ffprobeJson (inputUrl) {
  if (!FFPROBE) return Promise.resolve(null);
  const key = probeKey(inputUrl), hit = _probeCache.get(key);
  if (hit && Date.now() - hit.at < PROBE_TTL_MS) { _probeCache.delete(key); _probeCache.set(key, hit); return Promise.resolve(hit.json); }
  if (_probeInflight.has(key)) return _probeInflight.get(key);
  const pr = new Promise(resolve => {
    let fp; try { fp = spawn(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,start_time,format_name,size,bit_rate:stream=index,codec_type,codec_name,pix_fmt,channels,duration:stream_tags=language,title,DURATION:stream_disposition=default,forced,comment,hearing_impaired', '-of', 'json', inputUrl]); } catch (e) { return resolve(null); }
    // WebDAV and debrid servers can take a while to start sending a file that isn't cached yet
    let out = ''; const t = setTimeout(() => { try { fp.kill('SIGKILL'); } catch (e) {} }, /^https?:/i.test(String(inputUrl)) ? 25000 : 12000);
    fp.stdout.on('data', d => { out += d; }); fp.stderr.on('data', () => {});
    fp.on('error', () => { clearTimeout(t); resolve(null); });
    fp.on('close', () => {
      clearTimeout(t);
      let j = null; try { j = JSON.parse(out); } catch (e) {}
      if (j && Array.isArray(j.streams) && j.streams.length) {
        _probeCache.set(key, { at: Date.now(), json: j });
        while (_probeCache.size > PROBE_MAX) _probeCache.delete(_probeCache.keys().next().value);
      }
      resolve(j);
    });
  }).finally(() => _probeInflight.delete(key));
  _probeInflight.set(key, pr);
  return pr;
}
// The file's length: the container's, else the longest stream's, else MKV's per-stream DURATION
// tags ("00:42:13.123000000"), else size ÷ bitrate. Some files only have one of these.
function probeDuration (j) {
  const ok = n => (isFinite(n) && n > 0 ? n : 0);
  const f = j.format || {};
  let d = ok(parseFloat(f.duration));
  if (d) return d;
  for (const s of j.streams || []) {
    d = Math.max(d, ok(parseFloat(s.duration)));
    const tag = s.tags && (s.tags.DURATION || s.tags.duration || s.tags['DURATION-eng']);
    const m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(String(tag || '').trim());
    if (m) d = Math.max(d, ok(Number(m[1]) * 3600 + Number(m[2]) * 60 + parseFloat(m[3])));
  }
  if (d) return d;
  return ok(Number(f.size) * 8 / Number(f.bit_rate));
}
// Files that don't record their length (some MKVs): read through the file once, copying (no
// decoding), and note where it ends. A local 2 GB episode takes a few seconds; remembered after.
const _scanDur = new Map();
function scanDuration (inputUrl, ms) {
  const key = probeKey(inputUrl), hit = _scanDur.get(key);
  if (hit) return Promise.resolve(hit);
  if (!FFMPEG) return Promise.resolve(0);
  return new Promise(resolve => {
    let ff; try { ff = spawn(FFMPEG, ['-v', 'error', '-nostats', '-i', inputUrl, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-f', 'null', '-', '-progress', 'pipe:1']); } catch (e) { return resolve(0); }
    let last = 0, tail = '';
    const t = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) {} }, ms);
    ff.stdout.on('data', d => { tail = (tail + d).slice(-400); const m = tail.match(/out_time_us=(\d+)/g); if (m) last = Number(m[m.length - 1].split('=')[1]) / 1e6 || last; });
    ff.stderr.on('data', () => {});
    ff.on('close', code => {
      clearTimeout(t);
      const d = code === 0 && last > 1 ? last : 0;
      if (d) { _scanDur.set(key, d); while (_scanDur.size > 500) _scanDur.delete(_scanDur.keys().next().value); }
      resolve(d);
    });
    ff.on('error', () => { clearTimeout(t); resolve(0); });
  });
}
function ffprobeCodecs (inputUrl, cb) {
  ffprobeJson(inputUrl).then(j => {
    if (!j || !Array.isArray(j.streams) || !j.streams.length) return cb(null);   // nothing readable in it
    const streams = j.streams || [];
    const v = streams.find(s => s.codec_type === 'video') || {};
    const a = streams.find(s => s.codec_type === 'audio') || {};
    cb({ video: (v.codec_name || '').toLowerCase(), pix: (v.pix_fmt || '').toLowerCase(), audio: (a.codec_name || '').toLowerCase(), channels: Number(a.channels) || 0, format: ((j.format && j.format.format_name) || '').toLowerCase(), duration: probeDuration(j), start: Number(j.format && j.format.start_time) || 0,
      audioTracks: streams.filter(s => s.codec_type === 'audio').map(s => ({ channels: Number(s.channels) || 0, codec: (s.codec_name || '').toLowerCase() })) });
  }, () => cb(null));
}

// Automatic playback selection. This is deliberately conservative: direct play is chosen only
// for combinations that are broadly browser-friendly. Everything else uses HLS, where compatible
// H.264/AAC can be remuxed without quality loss and incompatible tracks are transcoded as needed.
function browserPlaybackPlan (rel, res) {
  const cfg = readConfig().webdav;
  if (!FFMPEG || !FFPROBE) return sendJSON(res, 200, { mode: 'direct', reason: 'probe-unavailable', ffmpeg: !!FFMPEG, ffprobe: !!FFPROBE });
  let inputUrl = mediaInput(cfg, rel);
  if (!inputUrl) return sendJSON(res, 400, { message: 'Bad path' });
  ffprobeCodecs(inputUrl, info => {
    if (!info) return sendJSON(res, 200, { mode: 'direct', reason: 'probe-failed', ffmpeg: true, ffprobe: true });
    const ext = path.extname(String(rel || '')).slice(1).toLowerCase();
    const v = String(info.video || '').toLowerCase();
    const a = String(info.audio || '').toLowerCase();
    const pix = String(info.pix || '').toLowerCase();
    const tenBit = /10|12/.test(pix);
    const mp4ish = ['mp4', 'm4v', 'mov'].includes(ext);
    const webm = ext === 'webm';
    const directVideo = !tenBit && ((mp4ish && ['h264', 'av1'].includes(v)) || (webm && ['vp8', 'vp9', 'av1'].includes(v)));
    const directAudio = (mp4ish && ['aac', 'mp3'].includes(a)) || (webm && ['opus', 'vorbis'].includes(a));
    const direct = !!(directVideo && directAudio);
    const hlsCopyVideo = !tenBit && v === 'h264';
    const hlsCopyAudio = ['aac', 'mp3'].includes(a);
    let mode = 'direct', decision = 'Direct play', reason = 'browser-compatible';
    if (!direct) {
      mode = 'hls';
      if (hlsCopyVideo && hlsCopyAudio) { decision = 'Remux'; reason = 'container'; }
      else if (hlsCopyVideo) { decision = 'Audio transcode'; reason = 'audio'; }
      else { decision = 'Video transcode'; reason = tenBit ? 'pixel-format' : 'video'; }
    }
    return sendJSON(res, 200, {
      mode, decision, reason, forceVideo: mode === 'hls' && !hlsCopyVideo,
      transcodeAudio: mode === 'hls' && !hlsCopyAudio,
      video: v, audio: a, audioChannels: info.channels || 0, audioTracks: info.audioTracks || [], pixelFormat: pix, container: ext || info.format || '', duration: info.duration || 0,
      ffmpeg: true, ffprobe: true
    });
  });
}
// Video encoder args for a quality preset. 'orig' = source resolution, visually-lossless CRF; lower tiers cap resolution.
const SEG_TIME = 6;
function qualityVideoArgs (q) {
  const cfg = readConfig().webdav;
  const cap = q === '480' ? 854 : q === '720' ? 1280 : q === '1080' ? 1920 : 0;
  const scale = cap ? ['-vf', "scale='min(" + cap + ",iw)':-2"] : [];
  const kf = ['-force_key_frames', 'expr:gte(t,n_forced*' + SEG_TIME + ')', '-g', '144', '-sc_threshold', '0'];
  const hw = cfg.hwAccel !== 'off' ? HWENC : null;
  if (hw === 'h264_nvenc') {
    const cq = q === '480' ? '26' : q === '720' ? '24' : q === '1080' ? '23' : '21';
    return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', cq, '-b:v', '0', '-pix_fmt', 'yuv420p', '-profile:v', 'high'].concat(kf, scale);
  }
  if (hw === 'h264_qsv') {
    const gq = q === '480' ? '26' : q === '720' ? '24' : q === '1080' ? '23' : '21';
    return ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', gq, '-pix_fmt', 'nv12', '-profile:v', 'high'].concat(kf, scale);
  }
  if (hw === 'h264_videotoolbox') {
    const br = q === '480' ? '2500k' : q === '720' ? '4500k' : q === '1080' ? '8000k' : '12000k';
    return ['-c:v', 'h264_videotoolbox', '-b:v', br, '-profile:v', 'high', '-pix_fmt', 'yuv420p'].concat(kf, scale);
  }
  // software (libx264) — speed preset chosen by the admin
  const crf = q === '480' ? '24' : q === '720' ? '22' : q === '1080' ? '20' : '18';
  const preset = ENC_PRESET[cfg.encSpeed] || 'veryfast';
  return ['-c:v', 'libx264', '-preset', preset, '-crf', crf, '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1'].concat(kf, scale);
}
function webdavTranscode (cfg, rel, name, opts, req, res) {
  opts = opts || {};
  let inputUrl = mediaInput(cfg, rel);
  try { if (!inputUrl) throw new Error('bad path'); }
  catch (e) { res.writeHead(400); return res.end('Bad path'); }

  ffprobeCodecs(inputUrl, info => {
    const forceVideo = opts.vc === '1';
    const forceStereo = opts.ac === '2';
    // Decide video: re-encode if forced, if probe says an unsupported codec, if 10/12-bit, or (probe failed) leave as copy to stay cheap.
    let doVideo;
    if (forceVideo) doVideo = true;
    else if (!info || !info.video) doVideo = false;                     // unknown → copy (cheap); user can force if it won't play
    else { const tenBit = /10|12/.test(info.pix); doVideo = !VIDEO_OK.includes(info.video) || tenBit; }
    // Decide audio: re-encode if forced stereo, if probe says non-AAC/MP3, or (probe failed) re-encode to AAC to be safe.
    let doAudio;
    const aidx = (opts.aidx != null && opts.aidx !== '') ? Math.max(0, parseInt(opts.aidx, 10) || 0) : null;
    if (forceStereo) doAudio = true;
    else if (aidx != null) doAudio = true;                              // a specific track was chosen → encode it to AAC
    else if (!info || !info.audio) doAudio = true;                      // unknown → AAC (the usual reason people transcode)
    else doAudio = !AUDIO_OK.includes(info.audio);

    const args = ['-hide_banner', '-loglevel', 'error', '-i', inputUrl, '-map', '0:v:0?', '-map', '0:a:' + (aidx != null ? aidx : 0) + '?'];
    if (doVideo) args.push('-c:v', 'libx264', '-preset', (ENC_PRESET[cfg.encSpeed] || 'veryfast'), '-crf', '23', '-pix_fmt', 'yuv420p', '-g', '48', '-sc_threshold', '0');
    else args.push('-c:v', 'copy');
    if (doAudio) { args.push('-c:a', 'aac', '-b:a', forceStereo ? '256k' : '448k'); if (forceStereo) args.push('-ac', '2'); }
    else args.push('-c:a', 'copy');
    args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');

    let ff;
    try { ff = spawn(FFMPEG, args); } catch (e) { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'Could not start ffmpeg: ' + e.message })); } return; }
    const tid = crypto.randomBytes(7).toString('hex');
    const who = currentUser(req);
    liveTranscodes.set(tid, {
      id: tid, ff, createdAt: Date.now(), last: Date.now(), user: (who && who.username) || '',
      title: path.basename(String(rel || '')), source: isLocalSource() ? 'local' : 'webdav',
      srcVideo: (info && info.video) || '', srcAudio: (info && info.audio) || '',
      copyVideo: !doVideo, copyAudio: !doAudio, quality: 'original', encoder: doVideo ? 'libx264' : 'copy'
    });
    const clearLive = () => liveTranscodes.delete(tid);
    let started = false, errBuf = '';
    ff.stderr.on('data', d => { errBuf += d.toString(); if (errBuf.length > 4000) errBuf = errBuf.slice(-4000); });
    ff.stdout.once('data', chunk => { started = true; res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' }); res.write(chunk); ff.stdout.pipe(res); });
    ff.on('error', e => { clearLive(); if (!started && !res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'ffmpeg error: ' + e.message })); } else { try { res.end(); } catch (_) {} } });
    ff.on('close', code => { clearLive(); if (!started && !res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'Transcode failed: ' + (errBuf.split('\n').filter(Boolean).pop() || ('ffmpeg exited ' + code)) })); } else { try { res.end(); } catch (_) {} } });
    const kill = () => { clearLive(); try { ff.kill('SIGKILL'); } catch (e) {} };
    req.on('close', kill); res.on('close', kill);
  });
}
// --- Seekable HLS transcode ---
// Builds a full VOD playlist up front (so the player can seek anywhere) and transcodes on demand:
// segments are produced linearly, and when the player seeks to a segment that isn't ready yet, the
// encoder is restarted at that point (-ss) with timestamps preserved (-copyts) so the timeline stays aligned.
function segName (k) { return 'seg' + String(k).padStart(5, '0') + '.ts'; }
/* ---------- reading a few bytes of the source (for the keyframe index) ---------- */
function sourceReader (rel) {
  if (isLocalSource()) {
    const file = localTarget(rel); let fh = null;
    return { read: async (off, len) => { if (!fh) fh = await fs.promises.open(file, 'r'); const b = Buffer.alloc(len); const r = await fh.read(b, 0, len, off); return b.subarray(0, r.bytesRead); },
      close: () => { if (fh) fh.close().catch(() => {}); } };
  }
  const cfg = readConfig().webdav; let base = webdavTarget(cfg, rel);
  const once = (url, off, len) => new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(e); }
    const lib = u.protocol === 'https:' ? https : http;
    const r = lib.request({ method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, timeout: 8000,
      headers: { Authorization: webdavAuthHeader(cfg), Range: 'bytes=' + off + '-' + (off + len - 1) } }, resp => {
      if ([301, 302, 307, 308].includes(resp.statusCode) && resp.headers.location) { resp.resume(); return resolve({ redirect: new URL(resp.headers.location, url).toString() }); }
      // a server that ignores Range would send the whole file: only usable for the very start
      if (resp.statusCode !== 206 && !(resp.statusCode === 200 && off === 0)) { resp.destroy(); return reject(new Error('HTTP ' + resp.statusCode)); }
      const chunks = []; let n = 0;
      resp.on('data', c => { chunks.push(c); n += c.length; if (n >= len) { resp.destroy(); resolve({ body: Buffer.concat(chunks).subarray(0, len) }); } });
      resp.on('end', () => resolve({ body: Buffer.concat(chunks).subarray(0, len) }));
      resp.on('error', e => { if (n >= len) return; reject(e); });
    });
    r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timed out'))); r.end();
  });
  return { read: async (off, len) => {
    for (let hop = 0; hop < 4; hop++) {
      const r = await once(base, off, len);
      if (r.redirect) { if (new URL(r.redirect).origin !== new URL(base).origin) throw new Error('redirected elsewhere'); base = r.redirect; continue; }
      return r.body;
    }
    throw new Error('too many redirects');
  }, close: () => {} };
}
// Keyframe times of an MKV (seconds from the start of the file), from its index. Cached.
const _kfCache = new Map();
async function keyframeIndex (rel, inputUrl, info) {
  if (!/matroska|webm/.test(String(info.format || '')) && !/\.(mkv|webm)$/i.test(String(rel))) return null;
  const key = probeKey(inputUrl);
  if (_kfCache.has(key)) return _kfCache.get(key);
  const src = sourceReader(rel);
  let ix = null;
  try { ix = await Promise.race([mediaIndex.readMkvIndex(src.read), new Promise(r => setTimeout(() => r(null), 9000))]); } catch (e) { ix = null; }
  src.close();
  _kfCache.set(key, ix); while (_kfCache.size > 300) _kfCache.delete(_kfCache.keys().next().value);
  return ix;
}
const mediaIndex = require('./media-index');
setTimeout(() => { exSupported().catch(() => {}); }, 4000).unref();   // check this ffmpeg once, before the first play

/* Exact mode (2.19): the video is copied and the stream is cut on the file's real keyframes,
   so every piece starts exactly where the playlist says, however playback got there (from
   the start, after a jump, or joining a watch party). Each ffmpeg run writes into its own
   folder; a piece is served once it is complete. */
function exRunFile (run, k) { return path.join(run.dir, segName(k)); }
function exRunLast (run) { let m = run.start; while (fs.existsSync(exRunFile(run, m))) m++; return m - 1; }   // highest piece the run has begun
function exHarvest (sess, run, finished) {
  const last = exRunLast(run);
  for (let k = run.start; k <= last; k++) {
    if (k === last && !finished) { try { fs.unlinkSync(exRunFile(run, k)); } catch (e) {} break; }   // half-written
    if (!sess.where.has(k)) sess.where.set(k, exRunFile(run, k));
  }
}
function exReady (sess, k) {
  if (sess.where.has(k)) return true;
  const run = sess.run;
  if (run && k >= run.start && fs.existsSync(exRunFile(run, k)) && (run.finished || fs.existsSync(exRunFile(run, k + 1)))) { sess.where.set(k, exRunFile(run, k)); return true; }
  return false;
}
function exAudioArgs (sess) {
  if (sess.copyAudio) return ['-c:a', 'copy'];
  const a = ['-c:a', 'aac', '-b:a', sess.ac === '2' ? '256k' : '448k']; if (sess.ac === '2') a.push('-ac', '2'); return a;
}
// ffmpeg's segment muxer counts its cut times from the first packet it is given (ffmpeg 5–7).
// Checked once with a tiny generated clip; if this ffmpeg behaves differently, exact mode stays
// off and streams are made the older way.
let _cutCheck = null;
function exSupported () {
  if (_cutCheck) return _cutCheck;
  _cutCheck = new Promise(resolve => {
    if (!FFMPEG) return resolve(false);
    let dir; try { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediarr-cut-')); } catch (e) { return resolve(false); }
    let ff; try { ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=3:r=10:s=64x64', '-c:v', 'mpeg2video', '-g', '5', '-output_ts_offset', '100',
      '-f', 'segment', '-segment_format', 'mpegts', '-segment_times', '1.5', '-segment_time_delta', '0.05', path.join(dir, 't%d.ts')]); } catch (e) { return resolve(false); }
    const t = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) {} }, 15000);
    ff.on('error', () => { clearTimeout(t); resolve(false); });
    ff.on('close', code => {
      clearTimeout(t);
      let n = 0; try { n = fs.readdirSync(dir).length; fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
      resolve(code === 0 && n === 2);
    });
  });
  return _cutCheck;
}
function exArgs (sess, k, only) {
  const b = sess.bounds, n = b.length - 1;
  const a = ['-hide_banner', '-loglevel', 'error'];
  // ffmpeg aims 0.13 s early when the video has B-frames; +0.14 lands on this keyframe either way
  if (k > 0) a.push('-ss', (b[k] + 0.14).toFixed(3), '-noaccurate_seek');
  a.push('-copyts', '-start_at_zero', '-i', sess.inputUrl, '-map', '0:v:0?', '-map', '0:a:' + (sess.aidx != null ? sess.aidx : 0) + '?', '-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb');
  a.push.apply(a, exAudioArgs(sess));
  // a constant offset keeps timestamps identical whether a run starts at the beginning or mid-film
  a.push('-muxdelay', '0', '-muxpreload', '0', '-output_ts_offset', '10');
  if (only && k < n - 1) a.push('-to', (b[k + 1] + 1).toFixed(3));   // just this piece (and a little of the next)
  const cuts = b.slice(k + 1, only ? Math.min(n, k + 2) : n).map(t => (t - b[k]).toFixed(3));
  a.push('-f', 'segment', '-segment_format', 'mpegts', '-segment_start_number', String(k));
  if (cuts.length) a.push('-segment_times', cuts.join(','), '-segment_time_delta', '0.05'); else a.push('-segment_time', '1000000');
  return a;
}
function exSpawn (sess, k) {
  if (sess.run && sess.ff) { const old = sess.run; try { sess.ff.kill('SIGKILL'); } catch (e) {} exHarvest(sess, old, old.finished); }
  sess.ff = null;
  const run = { start: k, dir: path.join(sess.dir, 'r' + (++sess.runs)), finished: false };
  try { fs.mkdirSync(run.dir, { recursive: true }); } catch (e) {}
  const a = exArgs(sess, k).concat([path.join(run.dir, 'seg%05d.ts')]);
  let ff; try { ff = spawn(FFMPEG, a); } catch (e) { sess.ffDone = true; sess.lastErr = e.message; return; }
  sess.ff = ff; sess.run = run; sess.startSeg = k; sess.ffDone = false; sess.lastRestart = Date.now();
  ff.stderr.on('data', d => { sess.lastErr = (d.toString().split('\n').filter(Boolean).pop() || sess.lastErr); });
  ff.on('close', code => { if (sess.run !== run) return; run.finished = code === 0; exHarvest(sess, run, run.finished); sess.ffDone = true; });
  ff.on('error', () => { if (sess.run === run) sess.ffDone = true; });
}
function exFill (sess, k) {
  sess.fills = sess.fills || new Map();
  if (sess.fills.has(k) || sess.fills.size >= 2) return;
  const dir = path.join(sess.dir, 'f' + (++sess.runs));
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return; }
  let ff; try { ff = spawn(FFMPEG, exArgs(sess, k, true).concat([path.join(dir, 'seg%05d.ts')])); } catch (e) { return; }
  sess.fills.set(k, ff);
  ff.on('close', code => { sess.fills.delete(k); const out = path.join(dir, segName(k)); if (code === 0 && !sess.where.has(k) && fs.existsSync(out)) sess.where.set(k, out); });
  ff.on('error', () => { sess.fills.delete(k); });
}
function hlsSpawn (sess, k) {
  if (sess.exact) return exSpawn(sess, k);
  if (sess.ff) { try { sess.ff.kill('SIGKILL'); } catch (e) {} sess.ff = null; }
  const a = hlsArgs(sess, k, sess.dir, 0);
  let ff; try { ff = spawn(FFMPEG, a); } catch (e) { sess.ff = null; sess.ffDone = true; sess.lastErr = e.message; return; }
  sess.ff = ff; sess.startSeg = k; sess.ffDone = false; sess.lastRestart = Date.now();
  ff.stderr.on('data', d => { sess.lastErr = (d.toString().split('\n').filter(Boolean).pop() || sess.lastErr); });
  ff.on('close', () => { if (sess.ff === ff) { sess.ffDone = true; } });
  ff.on('error', () => { if (sess.ff === ff) { sess.ffDone = true; } });
}
// One segment on the side, for a viewer who is somewhere else than the others sharing the
// session (a party guest's player asking for the start before it jumps to the party).
// The shared encoder keeps going where everyone else is watching.
function hlsFill (sess, k) {
  if (sess.exact) return exFill(sess, k);
  sess.fills = sess.fills || new Map();
  if (sess.fills.has(k) || sess.fills.size >= 2) return;
  const tmp = path.join(sess.dir, 'fill' + k);
  try { fs.mkdirSync(tmp, { recursive: true }); } catch (e) { return; }
  let ff; try { ff = spawn(FFMPEG, hlsArgs(sess, k, tmp, SEG_TIME)); } catch (e) { return; }
  sess.fills.set(k, ff);
  ff.on('close', () => {
    sess.fills.delete(k);
    const out = path.join(sess.dir, segName(k));
    try { if (!fs.existsSync(out) && fs.existsSync(path.join(tmp, segName(k)))) fs.renameSync(path.join(tmp, segName(k)), out); } catch (e) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  });
  ff.on('error', () => { sess.fills.delete(k); });
}
function hlsArgs (sess, k, outDir, dur) {
  const a = ['-hide_banner', '-loglevel', 'error'];
  if (k > 0) a.push('-copyts', '-start_at_zero', '-ss', String(k * SEG_TIME));
  if (dur) a.push('-t', String(dur));
  a.push('-i', sess.inputUrl, '-map', '0:v:0?', '-map', '0:a:' + (sess.aidx != null ? sess.aidx : 0) + '?');
  if (sess.copyVideo) {
    // Straight copy — the container changes (MKV -> MPEG-TS segments) but the video is untouched.
    a.push('-c:v', 'copy');
    if (String(sess.srcVideo).toLowerCase() === 'h264') a.push('-bsf:v', 'h264_mp4toannexb');
  } else {
    a.push.apply(a, qualityVideoArgs(sess.q));
  }
  if (sess.copyAudio) a.push('-c:a', 'copy');
  else { a.push('-c:a', 'aac', '-b:a', sess.ac === '2' ? '256k' : '448k'); if (sess.ac === '2') a.push('-ac', '2'); }
  a.push('-f', 'hls', '-hls_time', String(SEG_TIME), '-hls_list_size', '0', '-hls_flags', 'independent_segments+temp_file',
    '-hls_segment_type', 'mpegts', '-start_number', String(k),
    '-hls_segment_filename', path.join(outDir, 'seg%05d.ts'), path.join(outDir, '_ff.m3u8'));
  return a;
}
function hlsLastContig (sess) {
  if (sess.exact) { const run = sess.run; if (!run) return -1; const last = exRunLast(run); return run.finished ? last : last - 1; }
  let k = sess.startSeg; while (fs.existsSync(path.join(sess.dir, segName(k + 1)))) k++; return k;
}
function hlsSegReady (sess, k) { return sess.exact ? exReady(sess, k) : fs.existsSync(path.join(sess.dir, segName(k))); }   // temp_file flag → file appears only when finalized
const hlsSegPath = (sess, k) => (sess.exact ? sess.where.get(k) : path.join(sess.dir, segName(k)));
const hlsModeOf = s => (s.copyVideo ? (s.copyAudio ? 'remux' : 'remux-audio') : 'transcode');
function webdavHlsStart (rel, opts, res, req, user) {
  const cfg = readConfig().webdav;
  if (!isLocalSource() && (!cfg.url || !cfg.username)) return sendJSON(res, 400, { message: 'No download source is configured' });
  if (!FFMPEG) return sendJSON(res, 400, { message: 'ffmpeg is not available on the server' });
  const segs = safeSegments(rel); if (!segs.length) return sendJSON(res, 400, { message: 'No file specified' });
  logPlayOnce(user, rel, req);
  let inputUrl = mediaInput(cfg, rel);
  try { if (!inputUrl) throw new Error('bad path'); }
  catch (e) { return sendJSON(res, 400, { message: 'Bad path' }); }
  opts = opts || {};
  // Watch Together: everyone in the party watching this file with the same options shares one
  // session (one ffmpeg, one read of the source); each viewer gets its own id into it.
  const party = opts.party ? playerExtras.partyOf(opts.party) : null;
  const shareKey = party && party.path === segs.join('/') ? hlsShareKey(party.id, inputUrl, opts.aidx, opts.ac, opts.q, String(opts.vc) === '1') : '';
  const shared = shareKey && hlsShared.get(shareKey);
  if (shared && hlsSessions.has(shared.sid) && !(shared.ffDone && !hlsSegReady(shared, shared.startSeg))) {
    const vsid = crypto.randomBytes(9).toString('hex');
    shared.views.set(vsid, { k: -1, at: Date.now() }); hlsSessions.set(vsid, shared); shared.last = Date.now();
    return sendJSON(res, 200, { sid: vsid, duration: shared.duration, segTime: SEG_TIME, quality: shared.q, shared: true, viewers: shared.views.size,
      mode: hlsModeOf(shared), exact: !!shared.exact, video: shared.srcVideo, audio: shared.srcAudio });
  }
  ffprobeCodecs(inputUrl, async info => {
   try {
    let duration = (info && info.duration) ? info.duration : 0;
    const vcForced0 = String(opts.vc) === '1', q0 = ['orig', '1080', '720', '480'].includes(opts.q) ? opts.q : 'orig';
    const copy0 = !!info && !vcForced0 && q0 === 'orig' && !/10|12/.test(String(info.pix || '')) && String(info.video || '').toLowerCase() === 'h264';
    // MKV: the file's own index gives the keyframes (and the length, when ffprobe couldn't tell)
    const exOk = copy0 && await exSupported();
    const kix = info && (exOk || !duration) ? await keyframeIndex(segs.join('/'), inputUrl, info) : null;
    if (!duration && kix && kix.duration > 0) duration = kix.duration;
    if (!duration && info) duration = _scanDur.get(probeKey(inputUrl)) || 0;
    // Still no length → no seekable stream. Answer at once (the player plays the file directly or
    // converts it live) and measure the length in the background for next time.
    if (!duration && info && isLocalSource()) scanDuration(inputUrl, 120000).catch(() => {});
    if (!duration) return sendJSON(res, 422, { code: info ? 'no-duration' : 'probe-failed', message: info ? 'This file doesn’t say how long it is, so it can’t be converted in chunks' : 'The file couldn’t be read (the server may be slow or the file unavailable)' });
    const aidx = (opts.aidx != null && opts.aidx !== '') ? Math.max(0, parseInt(opts.aidx, 10) || 0) : null;
    const q = ['orig', '1080', '720', '480'].includes(opts.q) ? opts.q : 'orig';
    // where the stream is cut: on the file's keyframes when the video is copied, else every 6 s
    let bounds = exOk && kix ? mediaIndex.boundaries(kix.keyframes.map(t => t - (info.start || 0)), duration, SEG_TIME) : null;
    const exact = !!bounds;
    if (!bounds) { bounds = []; for (let t = 0; t < duration - 0.5 || !bounds.length; t += SEG_TIME) bounds.push(t); bounds.push(duration); }
    const nSegs = bounds.length - 1;
    // start where the viewer will be (a party joiner, a resume) instead of encoding the opening first
    const want = Math.max(0, Number(opts.start) || 0);
    let first = 0; while (first < nSegs - 1 && bounds[first + 1] <= want) first++;
    const sid = crypto.randomBytes(9).toString('hex');
    const dir = path.join(HLS_ROOT, sid);
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return sendJSON(res, 502, { message: 'Could not create temp dir' }); }
    // hand-write the full VOD playlist so the player has the whole timeline immediately
    let longest = SEG_TIME; for (let i = 0; i < nSegs; i++) longest = Math.max(longest, bounds[i + 1] - bounds[i]);
    let pl = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-TARGETDURATION:' + Math.ceil(longest) + '\n#EXT-X-MEDIA-SEQUENCE:0\n';
    for (let i = 0; i < nSegs; i++) { const d = bounds[i + 1] - bounds[i]; pl += '#EXTINF:' + (d > 0 ? d.toFixed(3) : SEG_TIME.toFixed(3)) + ',\n' + segName(i) + '\n'; }
    pl += '#EXT-X-ENDLIST\n';
    try { fs.writeFileSync(path.join(dir, 'index.m3u8'), pl); } catch (e) { return sendJSON(res, 502, { message: 'Could not write playlist' }); }
    // If the video stream is already browser-friendly and no resize was asked for, we can
    // remux (stream-copy) instead of re-encoding — near-zero CPU and it starts almost instantly.
    const vcForced = String(opts.vc) === '1';
    const tenBit = !!(info && /10|12/.test(String(info.pix || '')));
    // MPEG-TS HLS remux is intentionally limited to 8-bit H.264. VP8/VP9/AV1 may direct-play
    // in some browsers but are not safe to stream-copy into MPEG-TS segments.
    const canCopyVideo = !vcForced && q === 'orig' && info && !tenBit && String(info.video || '').toLowerCase() === 'h264';
    const audioOk = info && AUDIO_OK.includes(String(info.audio || '').toLowerCase());
    const canCopyAudio = audioOk && opts.ac !== '2' && aidx == null;
    const sess = { dir, inputUrl, aidx, ac: opts.ac, q, vc: vcForced, duration, nSegs, bounds, exact, where: new Map(), runs: 0, run: null, ff: null, startSeg: 0, ffDone: false, last: Date.now(), createdAt: Date.now(), lastErr: '',
                   user: (user && user.username) || '', title: path.basename(String(rel || '')), source: isLocalSource() ? 'local' : 'webdav',
                   copyVideo: !!canCopyVideo, copyAudio: !!canCopyAudio, srcVideo: (info && info.video) || '', srcAudio: (info && info.audio) || '', srcPix: (info && info.pix) || '' };
    sess.sid = sid; sess.views = new Map([[sid, { k: first, at: Date.now() }]]);
    if (shareKey && !hlsShared.has(shareKey)) { sess.shareKey = shareKey; hlsShared.set(shareKey, sess); }
    hlsSessions.set(sid, sess);
    hlsSpawn(sess, first);
    const t0 = Date.now();
    const check = () => {
      if (!hlsSessions.has(sid)) return;
      if (hlsSegReady(sess, first)) return sendJSON(res, 200, { sid, duration, segTime: SEG_TIME, quality: q, start: bounds[first],
        mode: hlsModeOf(sess), exact, video: sess.srcVideo, audio: sess.srcAudio });
      if (sess.ffDone && !hlsSegReady(sess, first)) { const e = sess.lastErr || 'ffmpeg exited before producing output'; hlsCleanup(sid); return sendJSON(res, 502, { message: 'Transcode failed: ' + e }); }
      if (Date.now() - t0 > 25000) { hlsCleanup(sid); return sendJSON(res, 504, { message: 'Transcode did not start in time' }); }
      setTimeout(check, 100);
    };
    setTimeout(check, 150);
   } catch (e) { if (!res.headersSent) sendJSON(res, 502, { message: 'Could not start the stream: ' + e.message }); }
  });
}
function webdavHlsFile (sid, file, res) {
  const sess = hlsSessions.get(sid);
  if (!sess) { res.writeHead(404); return res.end('session expired'); }
  if (!/^[A-Za-z0-9_.-]+$/.test(file) || file.indexOf('..') !== -1) { res.writeHead(400); return res.end('bad'); }
  sess.last = Date.now();
  const serve = () => fs.readFile((mm => (mm && sess.exact ? hlsSegPath(sess, parseInt(mm[1], 10)) : null) || path.join(sess.dir, file))(file.match(/^seg(\d+)\.ts$/)), (e, buf) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
  if (file.endsWith('.m3u8')) return serve();
  const m = file.match(/^seg(\d+)\.ts$/); if (!m) { res.writeHead(404); return res.end('not found'); }
  const k = parseInt(m[1], 10);
  const now = Date.now();
  if (sess.views) { const vw = sess.views.get(sid); if (vw) { vw.k = k; vw.at = now; } }
  if (hlsSegReady(sess, k)) return serve();
  // not ready: make sure an encoder is producing this segment (restart on a seek)
  const alive = sess.ff && !sess.ffDone;
  const contig = alive ? hlsLastContig(sess) : -1;
  const needRestart = !alive || k < sess.startSeg || (k - contig) > 10;
  // someone else sharing this session is watching what the encoder is making right now
  const othersHere = alive && sess.views && [...sess.views].some(([id, vw]) => id !== sid && now - vw.at < 8000 && vw.k >= sess.startSeg - 1 && vw.k <= contig + 12);
  if (needRestart && othersHere) hlsFill(sess, k);
  else if (needRestart && (now - (sess.lastRestart || 0) > 1200 || k < sess.startSeg)) hlsSpawn(sess, k);
  const t0 = Date.now(); let rescued = false;
  const wait = () => {
    if (!hlsSessions.has(sid)) { res.writeHead(404); return res.end('gone'); }
    if (hlsSegReady(sess, k)) return serve();
    // a side segment that didn't arrive: fall back to moving the encoder here
    if (!rescued && Date.now() - t0 > 6000 && !(sess.fills && sess.fills.has(k))) {
      const c2 = sess.ff && !sess.ffDone ? hlsLastContig(sess) : -1;
      if (!(sess.ff && !sess.ffDone) || k < sess.startSeg || k - c2 > 10) { rescued = true; hlsSpawn(sess, k); }
    }
    if (sess.ffDone && !hlsSegReady(sess, k) && !(sess.fills && sess.fills.has(k))) {
      // the encoder stopped short of this piece (it was past the end, or it failed): try once from here
      if (!rescued && k < sess.nSegs) { rescued = true; hlsSpawn(sess, k); } else { res.writeHead(404); return res.end('segment unavailable'); }
    }
    if (Date.now() - t0 > 30000) { res.writeHead(504); return res.end('segment timeout'); }
    setTimeout(wait, 100);
  };
  wait();
}
function webdavHlsStop (sid, res) {
  const s = hlsSessions.get(sid);
  // leaving a shared session: the others keep watching
  if (s && s.views && s.views.size > 1 && s.views.has(sid)) {
    s.views.delete(sid); hlsSessions.delete(sid);
    if (s.sid === sid) s.sid = s.views.keys().next().value;
  } else hlsCleanup(sid);
  res.writeHead(204); res.end();
}

function transcodeModeOf (s) {
  if (s.copyVideo && s.copyAudio) return 'Remux';
  if (s.copyVideo && !s.copyAudio) return 'Audio transcode';
  return 'Video transcode';
}
function mediarrTranscodeSessions () {
  const now = Date.now();
  const hwAllowed = readConfig().webdav.hwAccel !== 'off' && !!HWENC;
  const hls = [], seen = new Set();
  for (const [sid, s] of hlsSessions) {
    if (seen.has(s)) continue; seen.add(s);
    let progressPct = null;
    try { progressPct = s.nSegs ? Math.max(0, Math.min(100, Math.round(((hlsLastContig(s) + 1) / s.nSegs) * 100))) : null; } catch (_) {}
    hls.push({
      id: sid, kind: 'hls', user: s.views && s.views.size > 1 ? (s.user || '') + ' + ' + (s.views.size - 1) + ' in a watch party' : (s.user || ''), title: s.title || 'Media', source: s.source || '',
      mode: transcodeModeOf(s), video: s.srcVideo || '', audio: s.srcAudio || '', quality: s.q || 'orig',
      encoder: s.copyVideo ? 'copy' : (hwAllowed ? HWENC : 'libx264'), hardware: !s.copyVideo && hwAllowed,
      active: !!(s.ff && !s.ffDone), progressPct, duration: Number(s.duration) || 0,
      ageSeconds: Math.max(0, Math.round((now - (s.createdAt || s.last || now)) / 1000)),
      idleSeconds: Math.max(0, Math.round((now - (s.last || now)) / 1000))
    });
  }
  for (const [tid, s] of liveTranscodes) {
    hls.push({
      id: tid, kind: 'stream', user: s.user || '', title: s.title || 'Media', source: s.source || '',
      mode: transcodeModeOf(s), video: s.srcVideo || '', audio: s.srcAudio || '', quality: s.quality || 'original',
      encoder: s.encoder || (s.copyVideo ? 'copy' : 'libx264'), hardware: false, active: true, progressPct: null,
      ageSeconds: Math.max(0, Math.round((now - (s.createdAt || now)) / 1000)), idleSeconds: 0
    });
  }
  return hls.sort((a, b) => b.ageSeconds - a.ageSeconds);
}
async function transcodeDashboard () {
  const plex = await plexSessions(true);
  const mediarr = mediarrTranscodeSessions();
  const plexTranscoding = (plex.sessions || []).filter(s => s.tech && /transcode|direct stream/i.test(s.tech.mode || '')).length;
  return {
    now: Date.now(), autoSelect: !(readConfig().playback && readConfig().playback.autoSelect === false),
    ffmpeg: !!FFMPEG, ffprobe: !!FFPROBE, hwEncoder: HWENC || '', mediarr,
    plex: { configured: !!plex.configured, error: plex.error || '', count: plex.count || 0, transcoding: plexTranscoding, sessions: plex.sessions || [] },
    counts: { mediarr: mediarr.length, plex: plex.count || 0, plexTranscoding }
  };
}
// List the audio + (text) subtitle tracks in a file so the player can offer track selection.
const TEXT_SUBS = ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'dvb_teletext'];
function webdavTracks (rel, res) {
  const cfg = readConfig().webdav;
  if (!isLocalSource() && (!cfg.url || !cfg.username)) return sendJSON(res, 400, { message: 'No download source is configured' });
  if (!FFPROBE) return sendJSON(res, 200, { audio: [], subs: [] });
  const segs = safeSegments(rel); if (!segs.length) return sendJSON(res, 400, { message: 'No file specified' });
  let inputUrl = mediaInput(cfg, rel);
  try { if (!inputUrl) throw new Error('bad path'); }
  catch (e) { return sendJSON(res, 400, { message: 'Bad path' }); }
  ffprobeJson(inputUrl).then(j => {
    const streams = (j && j.streams) || [];
    const audio = [], subs = []; let ai = 0, si = 0;
    for (const s of streams) {
      const tags = s.tags || {};
      const lang = tags.language || tags.LANGUAGE || '';
      const title = tags.title || tags.TITLE || '';
      if (s.codec_type === 'audio') audio.push({ i: ai++, codec: s.codec_name || '', channels: s.channels || 0, lang, title });
      else if (s.codec_type === 'subtitle') subs.push({ i: si++, codec: s.codec_name || '', lang, title, text: TEXT_SUBS.includes((s.codec_name || '').toLowerCase()) });
    }
    sendJSON(res, 200, { audio, subs });
  }, () => sendJSON(res, 200, { audio: [], subs: [] }));
}
// Extract one text subtitle track to WebVTT so the player can show it as a <track>.
function webdavSubtitle (rel, sidx, res) {
  const cfg = readConfig().webdav;
  if (!isLocalSource() && (!cfg.url || !cfg.username)) { res.writeHead(400); return res.end('No download source configured'); }
  if (!FFMPEG) { res.writeHead(400); return res.end('ffmpeg unavailable'); }
  const segs = safeSegments(rel); if (!segs.length) { res.writeHead(400); return res.end('No file'); }
  const n = parseInt(sidx, 10); if (isNaN(n) || n < 0) { res.writeHead(400); return res.end('Bad subtitle index'); }
  let inputUrl = mediaInput(cfg, rel);
  try { if (!inputUrl) throw new Error('bad path'); }
  catch (e) { res.writeHead(400); return res.end('Bad path'); }
  let ff; try { ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', inputUrl, '-map', '0:s:' + n, '-f', 'webvtt', 'pipe:1']); }
  catch (e) { res.writeHead(502); return res.end('ffmpeg failed'); }
  let started = false;
  ff.stderr.on('data', () => {});
  ff.stdout.once('data', chunk => { started = true; res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' }); res.write(chunk); ff.stdout.pipe(res); });
  ff.on('error', () => { if (!started && !res.headersSent) { res.writeHead(502); res.end('ffmpeg error'); } });
  ff.on('close', () => { if (!started && !res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Could not extract subtitle'); } else { try { res.end(); } catch (_) {} } });
  res.on('close', () => { try { ff.kill('SIGKILL'); } catch (e) {} });
}
async function testWebdav (url, username, password, folder, source, localPath) {
  if (source === 'local') {
    const root = path.resolve(localPath || '');
    if (!root) throw new Error('Enter a folder path');
    let st; try { st = fs.statSync(root); } catch (e) {
      if (e.code === 'ENOENT') throw new Error('Folder does not exist: ' + root);
      if (e.code === 'EACCES') throw new Error('Permission denied — MEDIARR can\'t read ' + root);
      throw new Error(e.message);
    }
    if (!st.isDirectory()) throw new Error('That path is not a folder');
    const segs = safeSegments(folder);
    const dir = segs.length ? path.resolve(root, segs.join(path.sep)) : root;
    if (dir !== root && !dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) throw new Error('Subfolder escapes the configured folder');
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch (e) { throw new Error('Could not read ' + dir + ': ' + e.message); }
    const vids = entries.filter(e => e.isFile() && VIDEO_EXT.includes((e.name.split('.').pop() || '').toLowerCase())).length;
    return { name: 'Local folder', videos: vids, folders: entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).length };
  }
  const base = normUrl(url);
  if (!base || !username) throw new Error('Missing URL or username');
  const cfg = { url: base, username, password: password || readConfig().webdav.password, folder };
  const target = webdavTarget(cfg, '');
  const up = await upstream(target.endsWith('/') ? target : target + '/', {
    method: 'PROPFIND',
    headers: { Authorization: webdavAuthHeader(cfg), Depth: '1', 'Content-Type': 'application/xml', Accept: 'application/xml' }
  });
  if (up.status === 401) throw new Error('Unauthorized — check username/password');
  if (up.status === 404) throw new Error('Folder not found on the server');
  if (up.status >= 400)  throw new Error('Server returned HTTP ' + up.status);
  const entries = parsePropfind(up.body.toString('utf8'));
  const vids = entries.filter(e => !e.isDir && (VIDEO_EXT.includes((e.name.split('.').pop() || '').toLowerCase()))).length;
  return { name: 'WebDAV', videos: vids, folders: entries.filter(e => e.isDir).length };
}

const mediaHealth = require('./media-health').createMediaHealth({
  readConfig, writeConfig, upstream, normUrl, arrListAll, arrCommand: (svc, cmd) => arrCommand(svc, cmd), dataDir: DATA_DIR,
  notify: (...a) => notify(...a), sendJSON, readBody, log: m => console.log('  ' + m)
});
const plexCare = require('./plex-maintenance').createPlexCare({
  readConfig, writeConfig, upstream, normUrl, dataDir: DATA_DIR, notify: (...a) => notify(...a), sendJSON, readBody, log: m => console.log('  ' + m)
});
// movies the finished-movies cleanup took off Radarr's list: still shown as added, listed and playable (2.30)
const keptMovies = require('./kept-movies').createKeptMovies({ dataDir: DATA_DIR, log: m => console.log('  ' + m) });
const arrCare = require('./arr-maintenance').createArrCare({
  readConfig, writeConfig, normUrl, dataDir: DATA_DIR, sendJSON, readBody, notify: (...a) => notify(...a), version: APP_VERSION, log: m => console.log('  ' + m),
  kept: keptMovies, libraryChanged: () => { invalidateLive('radarr'); scheduleLibraryReconcile('radarr', 500); }
});
const downloadGuard = require('./download-guard').createDownloadGuard({
  readConfig, writeConfig, upstream, normUrl, sabCall: (...a) => sabCall(...a), dataDir: DATA_DIR, sendJSON, readBody, notify: (...a) => notify(...a), log: m => console.log('  ' + m)
});
const speedTest = require('./speed-test').createSpeedTest({
  readConfig, writeConfig, upstream, dataDir: DATA_DIR, sendJSON, readBody, watching: () => activeMediaList(180000).length > 0,
  logError: (...a) => logError(...a), log: m => console.log('  ' + m)
});
const arrIndexers = require('./arr-indexers').createArrIndexers({
  readConfig, normUrl, upstream, dataDir: DATA_DIR, sendJSON, readBody, logError: (...a) => logError(...a), log: m => console.log('  ' + m)
});
const ftpServer = require('./ftp-server').createFtpServer({
  readConfig, writeConfig, dataDir: DATA_DIR, sendJSON, readBody, host: HOST, webPort: Number(PORT) || 7575, videoExt: VIDEO_EXT,
  localRoot: () => localTarget(''), isLocal: isLocalSource, webdavEntries, webdavOpen,
  findUser: name => findUser(name), userApproved: u => userApproved(u), verifyPassword: (...a) => verifyPassword(...a),
  loginBlocked, loginFailed, loginSucceeded, addsTodayCount: n => addsTodayCount(n), markActivity: (...a) => markMediaActivity(...a),
  logAdd: e => logAdd(e), logError: (...a) => logError(...a), notify: (...a) => notify(...a), log: m => console.log('  ' + m)
});
const netflixTitles = require('./netflix-titles').createNetflixTitles({
  readConfig, writeConfig, upstream, dataDir: DATA_DIR, sendJSON, readBody, notify: (...a) => notify(...a), logAdd: e => logAdd(e), logError: (...a) => logError(...a),
  lookup: (svc, term) => arrLookup(svc, term), addToArr: (...a) => addToArr(...a), libraryIds: svc => liveLibraryIds(svc), log: m => console.log('  ' + m)
});
const watchHistory = require('./watch-history').createWatchHistory({
  db: store.db, readConfig, writeConfig, upstream, normUrl, sessionTech, clientIp, sendJSON, readBody, log: m => console.log('  ' + m)
});
const linkConvert = require('./link-convert').createLinkConvert({
  ffmpeg: () => FFMPEG, ffprobe: () => FFPROBE, mediaInput: rel => mediaInput(readConfig().webdav, rel), isLocalSource, localTarget,
  probeJson: input => ffprobeJson(input), extSubs: rel => playerExtras.subsFor(rel), extSubFile: (rel, id) => playerExtras.subFile(rel, id),
  readConfig, dataDir: DATA_DIR, encSpeed: () => ENC_PRESET[(readConfig().webdav || {}).encSpeed] || 'veryfast', log: m => console.log('  ' + m)
});
const videoLinks = require('./video-links').createVideoLinks({ convert: linkConvert, onPlay: (k, rel, req, how) => { try { watchHistory.fromLink(k, rel, req, how); } catch (_) {} },
  store, fs, path, readConfig, readUsers, userApproved, isLocalSource, localTarget, webdavTarget, webdavAuthHeader, upstream,
  safeSegments, parsePropfind, VIDEO_EXT, webdavStream, requestBaseUrl, clientIp, sendJSON, readBody, linkExpiryFor
});
const playerExtras = require('./player-extras').createPlayerExtras({
  readConfig, writeConfig, isLocalSource, localTarget, mediaInput, webdavTarget, webdavAuthHeader, upstream, safeSegments, parsePropfind,
  VIDEO_EXT, ffmpeg: () => FFMPEG, ffprobe: () => FFPROBE, dataDir: DATA_DIR, sendJSON, readBody, version: APP_VERSION,
  hlsAdopt: (sid, partyId, rel) => hlsAdopt(sid, partyId, rel),
  log: m => console.log('  ' + m)
});

/* ---------- auto add queue (server-side, survives page reloads) ---------- */
async function arrPost (svc, subPath, bodyObj) {
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) return { ok: false, message: svc + ' is not configured' };
  try {
    const body = Buffer.from(JSON.stringify(bodyObj));
    const up = await upstream(normUrl(cfg.url) + subPath, { method: 'POST', headers: { 'X-Api-Key': cfg.apiKey, 'Content-Type': 'application/json', 'Content-Length': body.length }, body });
    if (up.status >= 400) {
      let msg = 'HTTP ' + up.status;
      try { const j = JSON.parse(up.body.toString('utf8')); if (Array.isArray(j) && j[0] && j[0].errorMessage) msg = j[0].errorMessage; else if (j.message) msg = j.message; } catch (e) {}
      return { ok: false, status: up.status, message: msg };
    }
    let data = null; try { data = JSON.parse(up.body.toString('utf8')); } catch (e) {}
    return { ok: true, data };
  } catch (e) { return { ok: false, message: e.message }; }
}
let autoJob = null, autoTimer = null;
function readAutoJob () { try { return JSON.parse(fs.readFileSync(AUTOADD_PATH, 'utf8')); } catch (e) { return null; } }
function saveAutoJob () { try { if (autoJob) fs.writeFileSync(AUTOADD_PATH, JSON.stringify(autoJob)); else fs.rmSync(AUTOADD_PATH, { force: true }); } catch (e) {} }
function autoStatus () {
  if (!autoJob) return { running: false, job: null };
  const j = autoJob;
  return { running: j.status === 'running', job: {
    label: j.label, status: j.status, total: j.items.length, index: j.index,
    added: j.added, skipped: j.skipped, failed: j.failed, tooShort: j.tooShort || 0, minRuntime: j.minRuntime || 0,
    intervalMinutes: j.intervalMinutes, startedAt: j.startedAt, nextAt: j.nextAt || null,
    user: j.username, log: j.log.slice(-40)
  } };
}
function autoLog (icon, title, msg) { autoJob.log.push({ ts: Date.now(), icon, title, msg }); if (autoJob.log.length > 300) autoJob.log.splice(0, autoJob.log.length - 300); }
function autoFinish (status) {
  if (!autoJob) return;
  autoJob.status = status; autoJob.nextAt = null;
  if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
  saveAutoJob();
}
async function autoStep () {
  if (!autoJob || autoJob.status !== 'running') return;
  if (autoJob.index >= autoJob.items.length) return autoFinish('done');
  const it = autoJob.items[autoJob.index++];
  const isMovie = it.kind !== 'series';
  const svc = isMovie ? 'radarr' : 'sonarr';
  const cfg = readConfig()[svc];
  try {
    const owner = autoJob.role === 'admin' ? null : readUsers().users.find(x => x.username === autoJob.username);
    if (!cfg.url || !cfg.apiKey) { autoJob.failed++; autoLog('⚠', it.title, svc + ' not configured'); }
    else if (owner && !addAllowed(owner, svc)) { autoJob.skipped++; autoLog('⏭', it.title, 'adding ' + ADD_KIND_LABEL[SVC_ADD_KIND[svc]] + ' is turned off for ' + autoJob.username); }
    else if (autoJob.role !== 'admin' && autoJob.dailyLimit > 0 && addsTodayCount(autoJob.username) >= autoJob.dailyLimit) {
      autoLog('⏹', it.title, 'daily add limit reached — stopping'); autoFinish('stopped'); saveAutoJob(); return;
    } else {
      // Use the same tolerant lookup the rest of the app uses, so this works on any *arr version.
      const term = addTerm(svc, { imdbId: it.imdbId, tmdbId: it.tmdbId, tvdbId: it.tvdbId, title: it.title });
      const look = term ? await arrLookup(svc, term) : { ok: false };
      if (!look.ok) {
        autoJob.failed++;
        const i = (look.info || {});
        autoLog('⚠', it.title, 'lookup failed' + (i.status ? ' (HTTP ' + i.status + ')' : i.error ? ' (' + i.error + ')' : ''));
      } else {
        const list = look.items;
        let obj = null;
        if (it.imdbId) obj = list.find(f => String(f.imdbId || '').toLowerCase() === String(it.imdbId).toLowerCase());
        if (!obj && it.tmdbId) obj = list.find(f => String(f.tmdbId) === String(it.tmdbId));
        if (!obj && it.tvdbId) obj = list.find(f => String(f.tvdbId) === String(it.tvdbId));
        if (!obj) obj = list[0] || null;
        if (!obj) { autoJob.failed++; autoLog('⚠', it.title, 'not found'); }
        else if (obj.id) { autoJob.skipped++; autoLog('•', it.title, 'already in library'); }
        else {
          // runtime gate: Radarr gives a movie's length, Sonarr an episode's; fall back to TMDB.
          let runtime = Number(obj.runtime) || 0;
          const minRt = Number(autoJob.minRuntime) || 0;
          if (minRt > 0 && !runtime) {
            const id = it.tmdbId || obj.tmdbId;
            if (id) {
              const d = await tmdbJson((isMovie ? '/movie/' : '/tv/') + id);
              if (d) runtime = isMovie ? (Number(d.runtime) || 0) : (Array.isArray(d.episode_run_time) && d.episode_run_time.length ? Number(d.episode_run_time[0]) || 0 : 0);
            }
          }
          if (minRt > 0 && runtime > 0 && runtime < minRt) {
            autoJob.tooShort = (autoJob.tooShort || 0) + 1;
            autoLog('⏱', it.title, runtime + ' min — under the ' + minRt + ' min minimum');
          } else if (!cfg.rootFolderPath) {
            autoJob.failed++; autoLog('⚠', it.title, 'no root folder set for ' + svc);
          } else {
            const body = isMovie
              ? Object.assign({}, obj, { qualityProfileId: Number(cfg.qualityProfileId) || 1, rootFolderPath: cfg.rootFolderPath, monitored: true, minimumAvailability: 'released', addOptions: { searchForMovie: true } })
              : Object.assign({}, obj, { qualityProfileId: Number(cfg.qualityProfileId) || 1, rootFolderPath: cfg.rootFolderPath, monitored: true, seasonFolder: true, addOptions: { monitor: 'all', searchForMissingEpisodes: true } });
            const r = await arrCreate(svc, body);
            if (r.ok) {
              autoJob.added++; autoLog('✓', it.title, 'added' + (runtime ? ' · ' + runtime + ' min' : ''));
              if (it.tmdbId) rememberExt(isMovie ? 'movie' : 'series', it.tmdbId, obj.imdbId || '', obj.tvdbId || null);
              invalidateLive(svc);
              logAdd({ ts: Date.now(), username: autoJob.username, role: autoJob.role, service: svc, type: isMovie ? 'movie' : 'series', title: it.title || obj.title, year: obj.year || '', ip: autoJob.ip || '' });
              notify('added', (isMovie ? '🎬 ' : '📺 ') + (obj.title || it.title) + (obj.year ? ' (' + obj.year + ')' : ''), 'Auto added to ' + (isMovie ? 'Radarr' : 'Sonarr'), 'good',
                { svc, item: Object.assign({}, obj, r.data && r.data.id ? r.data : {}) });
            } else { autoJob.failed++; autoLog('⚠', it.title, r.message || 'add failed'); }
          }
        }
      }
    }
  } catch (e) { autoJob.failed++; autoLog('⚠', it.title, e.message || 'error'); }

  if (autoJob.index >= autoJob.items.length) {
    notify('jobs', '✅ Auto add finished', autoJob.label + ' — ' + autoJob.added + ' added, ' + autoJob.skipped + ' already there' + (autoJob.failed ? ', ' + autoJob.failed + ' failed' : ''), 'good');
    autoFinish('done'); return;
  }
  const delay = Math.max(0, autoJob.intervalMinutes * 60000);
  autoJob.nextAt = Date.now() + delay;
  saveAutoJob();
  autoTimer = setTimeout(autoStep, delay);
}
// Resume an interrupted job after a restart.
(function resumeAutoJob () {
  const j = readAutoJob();
  if (j && j.status === 'running' && j.index < j.items.length) {
    autoJob = j;
    const wait = Math.max(3000, (j.nextAt || 0) - Date.now());
    autoTimer = setTimeout(autoStep, wait);
    try { console.log('[mediarr] resuming auto-add: ' + j.index + '/' + j.items.length); } catch (e) {}
  } else if (j) { autoJob = j; }
})();

/* ---------- public API (per-user key) ---------- */
async function apiV1 (sub, req, res, u, me) {
  const method = req.method;
  if (sub === '/ping' && method === 'GET') {
    return sendJSON(res, 200, { ok: true, user: me.username, role: me.role, dailyLimit: me.dailyLimit || 0, addedToday: addsTodayCount(me.username), canAdd: userCanAdd(me) });
  }
  if (sub === '/search' && method === 'GET') {
    const q = (u.searchParams.get('q') || u.searchParams.get('query') || '').trim();
    if (!q) return sendJSON(res, 400, { error: 'Missing q' });
    const type = (u.searchParams.get('type') || 'all').toLowerCase();
    const limit = Math.min(50, Number(u.searchParams.get('limit')) || 20);
    if (!readConfig().tmdb.apiKey) return sendJSON(res, 400, { error: 'TMDB is not configured on this server' });
    const want = type === 'movie' ? ['movie'] : (type === 'series' || type === 'tv') ? ['tv'] : ['movie', 'tv'];
    const out = [];
    for (const t of want) {
      const d = await tmdbJson('/search/' + t + '?query=' + encodeURIComponent(q) + '&include_adult=false');
      for (const r of ((d && d.results) || [])) {
        out.push({
          type: t === 'tv' ? 'series' : 'movie',
          title: r.title || r.name || '',
          year: (r.release_date || r.first_air_date || '').slice(0, 4),
          tmdbId: r.id, overview: (r.overview || '').slice(0, 500),
          poster: r.poster_path ? ('https://image.tmdb.org/t/p/w500' + r.poster_path) : '',
          rating: r.vote_average || null
        });
      }
    }
    out.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    return sendJSON(res, 200, { query: q, count: Math.min(out.length, limit), results: out.slice(0, limit) });
  }
  if (sub === '/library' && method === 'GET') {
    const type = (u.searchParams.get('type') || 'all').toLowerCase();
    const out = {};
    if (type !== 'series' && type !== 'tv') {
      const mr = await arrListAll('radarr', '/api/v3/movie'); const m = mr.ok ? mr.items : [];
      out.movies = (m || []).map(x => ({ title: x.title, year: x.year, tmdbId: x.tmdbId, imdbId: x.imdbId || '', hasFile: !!x.hasFile }));
    }
    if (type !== 'movie') {
      const sr = await arrListAll('sonarr', '/api/v3/series'); const s = sr.ok ? sr.items : [];
      out.series = (s || []).map(x => ({ title: x.title, year: x.year, tvdbId: x.tvdbId, imdbId: x.imdbId || '' }));
    }
    return sendJSON(res, 200, out);
  }
  if (sub === '/activity' && method === 'GET') {
    const windowMs = Math.min(3600000, Math.max(10000, (Number(u.searchParams.get('window')) || 120) * 1000));
    const mine = me.role !== 'admin';
    let media = activeMediaList(windowMs);
    if (mine) media = media.filter(a => a.username === me.username);   // non-admins only see themselves
    const out = {
      now: new Date().toISOString(),
      windowSeconds: Math.round(windowMs / 1000),
      scope: mine ? 'self' : 'all',
      media,                                   // who is streaming / downloading through MEDIARR
      counts: {
        streaming: media.filter(a => a.what === 'streaming' || a.what === 'playing').length,
        downloading: media.filter(a => a.what === 'downloading').length
      }
    };
    // Live Plex sessions (admins only — it covers every user on the server)
    if (!mine && u.searchParams.get('plex') !== '0') {
      try {
        const px = await plexSessions(true);   // admin-only branch already
        out.plex = { count: px.count || 0, sessions: px.sessions || [] };
      } catch (e) { out.plex = { count: 0, sessions: [], error: 'Plex unavailable' }; }
    }
    // Background jobs, so a script can tell whether the server is busy
    if (!mine) {
      const auto = autoStatus(), miss = missStatus();
      out.jobs = {
        autoAdd: auto.job ? { status: auto.job.status, index: auto.job.index, total: auto.job.total, label: auto.job.label } : null,
        missingEpisodes: miss.job ? { status: miss.job.status, index: miss.job.index, total: miss.job.total } : null,
        libraryScan: libCacheStatus().scanning
      };
    }
    return sendJSON(res, 200, out);
  }
  if (sub === '/sessions' && method === 'GET') {
    if (me.role !== 'admin') return sendJSON(res, 403, { error: 'Admin only' });
    const now = Date.now();
    const list = [];
    for (const [, sess] of sessions) {
      if (!sess || sess.expires < now) continue;
      list.push({
        username: sess.username,
        expiresInSeconds: Math.max(0, Math.round((sess.expires - now) / 1000)),
        lastActivity: sess.lastActivity ? new Date(sess.lastActivity).toISOString() : null,
        activity: sess.activity || null
      });
    }
    list.sort((a, b) => b.expiresInSeconds - a.expiresInSeconds);
    return sendJSON(res, 200, { count: list.length, sessions: list });
  }
  if (sub === '/add' && method === 'POST') {
    let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
    const r = await addToArr(b, me, req);
    return sendJSON(res, r.status, r.body.ok ? r.body : { error: r.body.message });
  }
  sendJSON(res, 404, { error: 'Unknown endpoint. Try /api/v1/ping, /search, /library, /add, /activity or /sessions' });
}

// Raw fetch that reports exactly what happened — the basis of the admin diagnostics.
async function arrRaw (svc, subPath, timeoutMs) {
  const cfg = readConfig()[svc];
  const t0 = Date.now();
  try {
    const up = await upstream(normUrl(cfg.url) + subPath, { headers: { 'X-Api-Key': cfg.apiKey, Accept: 'application/json' }, timeout: timeoutMs || 90000 });
    const text = up.body ? up.body.toString('utf8') : '';
    const out = { path: subPath, status: up.status, ms: Date.now() - t0, bytes: up.body ? up.body.length : 0,
                  type: (up.headers['content-type'] || '').split(';')[0] };
    if (up.status >= 400) { out.snippet = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180); return out; }
    try { out.json = JSON.parse(text); } catch (e) { out.parseError = e.message; out.snippet = text.slice(0, 180); }
    return out;
  } catch (e) { return { path: subPath, status: 0, ms: Date.now() - t0, error: e.message }; }
}
function libPaths (svc) {
  if (svc === 'lidarr') return ['/api/v1/artist'];
  const n = svc === 'radarr' ? 'movie' : 'series';
  return ['/api/v3/' + n, '/api/v3/' + n + '?page=1&pageSize=1000', '/api/v1/' + n, '/api/' + n];
}

// Radarr/Sonarr have returned plain arrays historically, but newer builds may answer a paged
// object ({page,pageSize,totalRecords,records:[...]}). Accept either, and page through if needed.
function unwrapArrList (d) {
  if (Array.isArray(d)) return { items: d, paged: false };
  if (d && typeof d === 'object') {
    for (const k of ['records', 'items', 'results', 'data', 'movies', 'series']) {
      if (Array.isArray(d[k])) return { items: d[k], paged: true, total: Number(d.totalRecords || d.total || d[k].length) };
    }
  }
  return { items: null, paged: false };
}
function describeShape (d) {
  if (d == null) return 'null / empty body';
  if (Array.isArray(d)) return 'array(' + d.length + ')';
  if (typeof d === 'object') return 'object with keys: ' + Object.keys(d).slice(0, 8).join(', ');
  return typeof d;
}
async function arrListAll (svc, basePath) {
  let first = null, usedPath = basePath, lastInfo = null;
  for (const cand of libPaths(svc)) {
    const raw = await arrRaw(svc, cand);
    lastInfo = raw;
    if (raw.status >= 200 && raw.status < 300 && raw.json !== undefined) {
      const probe = unwrapArrList(raw.json);
      if (probe.items) { first = raw.json; usedPath = cand; break; }
    }
  }
  const u1 = unwrapArrList(first);
  if (!u1.items) return { ok: false, shape: describeShape(first), info: lastInfo };
  basePath = usedPath;
  if (!u1.paged) return { ok: true, items: u1.items };
  // paged response — pull the rest
  const all = u1.items.slice();
  const total = u1.total || all.length;
  const size = all.length || 100;
  for (let page = 2; all.length < total && page <= 200; page++) {
    const sep = basePath.includes('?') ? '&' : '?';
    const d = await arrJson(svc, basePath + sep + 'page=' + page + '&pageSize=' + size);
    const u = unwrapArrList(d);
    if (!u.items || !u.items.length) break;
    all.push.apply(all, u.items);
  }
  return { ok: true, items: all, paged: true };
}

// Probe a service live and report exactly what came back — used by the admin diagnostics.
async function arrProbe (svc) {
  const cfg = readConfig()[svc];
  const out = { service: svc, configured: !!(cfg.url && cfg.apiKey), url: cfg.url || '', hasKey: !!cfg.apiKey };
  if (!cfg.url) { out.ok = false; out.message = 'No URL set in Settings'; return out; }
  if (!cfg.apiKey) { out.ok = false; out.message = 'No API key saved in Settings'; return out; }
  try {
    const st = await upstream(normUrl(cfg.url) + '/api/v3/system/status', { headers: { 'X-Api-Key': cfg.apiKey, Accept: 'application/json' } });
    out.status = st.status;
    if (st.status === 401 || st.status === 403) { out.ok = false; out.message = 'Rejected the API key (HTTP ' + st.status + ') — re-copy it from ' + svc + ' → Settings → General → Security'; return out; }
    if (st.status >= 400) { out.ok = false; out.message = 'HTTP ' + st.status + ' from ' + svc + ' — check the URL (include the port, and any base path)'; return out; }
    let info = {}; try { info = JSON.parse(st.body.toString('utf8')); } catch (e) {}
    out.version = info.version || ''; out.instance = info.instanceName || '';
    // Try each candidate list endpoint and record precisely what each one did.
    out.attempts = [];
    let good = null;
    for (const cand of libPaths(svc)) {
      const raw = await arrRaw(svc, cand);
      const a = { path: cand, status: raw.status, ms: raw.ms, bytes: raw.bytes || 0, type: raw.type || '' };
      if (raw.error) a.result = 'network error: ' + raw.error;
      else if (raw.status >= 400) a.result = 'HTTP ' + raw.status + (raw.snippet ? ' — ' + raw.snippet : '');
      else if (raw.parseError) a.result = 'not JSON (' + raw.type + ') — ' + (raw.snippet || raw.parseError);
      else {
        const un = unwrapArrList(raw.json);
        if (un.items) { a.result = un.items.length + ' items' + (un.paged ? ' (paged, total ' + (un.total || '?') + ')' : ''); if (!good) good = { path: cand, un }; }
        else a.result = 'unexpected shape → ' + describeShape(raw.json);
      }
      out.attempts.push(a);
      if (good) break;
    }
    if (!good) {
      out.ok = false;
      const first = out.attempts[0] || {};
      out.message = 'Connected, but no library endpoint worked. ' + (first.result || '');
      return out;
    }
    const r = await arrListAll(svc, good.path);
    out.ok = true; out.count = r.ok ? r.items.length : good.un.items.length; out.paged = !!(r.paged || good.un.paged); out.endpoint = good.path;
    out.message = out.count ? (out.count + ' items visible via ' + good.path + (out.paged ? ' (paged)' : '')) : 'Connected, but the library is empty — has anything been added to ' + svc + ' yet?';
    return out;
  } catch (e) {
    out.ok = false;
    const m = String(e.message || e);
    out.message = /ECONNREFUSED/.test(m) ? 'Connection refused — is ' + svc + ' running at that address?'
      : /ENOTFOUND|EAI_AGAIN/.test(m) ? 'Host not found — check the URL'
      : /ETIMEDOUT|timeout/i.test(m) ? 'Timed out — wrong port, or blocked by a firewall'
      : /certificate|SSL|TLS/i.test(m) ? 'TLS error — try http:// instead of https://'
      : m;
    return out;
  }
}

// Fire a Radarr/Sonarr command on whichever API route exists.
async function arrCommand (svc, cmd) {
  let last = null;
  const bases = svc === 'lidarr' ? ['/api/v1/command'] : ['/api/v3/command', '/api/v1/command', '/api/command'];
  for (const base of bases) {
    const r = await arrPost(svc, base, cmd);
    if (r.ok) return { ok: true, data: r.data };
    last = r;
    if (r.status && r.status !== 404) break;
    if (!r.status) break;
  }
  return { ok: false, message: (last && last.message) || 'Command failed' };
}
async function waitForCommand (svc, id, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 120000);
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 2000));
    let done = false;
    for (const base of ['/api/v3/command/', '/api/v1/command/', '/api/command/']) {
      const raw = await arrRaw(svc, base + id, 20000);
      if (raw.status >= 200 && raw.status < 300 && raw.json) {
        const st = String(raw.json.status || '').toLowerCase();
        if (st === 'completed' || st === 'failed' || st === 'aborted') return st;
        done = true; break;
      }
    }
    if (!done) return 'unknown';
  }
  return 'timeout';
}
// Episodes that are monitored, already aired, and have no file.
function missingFrom (episodes) {
  const now = Date.now();
  return (episodes || []).filter(e =>
    e.monitored && !e.hasFile && Number(e.seasonNumber) > 0 &&
    e.airDateUtc && new Date(e.airDateUtc).getTime() <= now);
}

/* Background job: rescan each series, work out what's actually missing, then search for it. */
/* Fast pass: ask Sonarr directly which episodes are already known to be missing.
   One paged call covers the whole library, instead of rescanning every series. */
// Sonarr's wanted/missing list, cached for 5 minutes (cleared on any Sonarr change).
// The explicit "search missing episodes" job still uses the live scan.
const MISSING_SCAN_TTL_MS = 5 * 60 * 1000;
function fastMissingScan () { return memo('missing:sonarr', MISSING_SCAN_TTL_MS, fastMissingScanLive); }
async function fastMissingScanLive () {
  const out = new Map();          // seriesId -> { id, title, count }
  let page = 1, pages = 1, seen = 0;
  while (page <= pages && page <= 40) {
    let got = null;
    for (const base of ['/api/v3/wanted/missing', '/api/v1/wanted/missing', '/api/wanted/missing']) {
      const raw = await arrRaw('sonarr', base + '?page=' + page + '&pageSize=200&sortKey=airDateUtc&monitored=true&includeSeries=true', 45000);
      if (raw.status >= 200 && raw.status < 300 && raw.json) { got = raw.json; break; }
    }
    if (!got) return { ok: false };
    const recs = got.records || got.Records || (Array.isArray(got) ? got : []);
    pages = got.totalRecords ? Math.ceil(Number(got.totalRecords) / 200) : 1;
    for (const e of recs) {
      if (!e || e.hasFile) continue;
      if (Number(e.seasonNumber) === 0) continue;                 // ignore specials
      const sid = e.seriesId || (e.series && e.series.id);
      if (!sid) continue;
      const title = (e.series && e.series.title) || ('Series ' + sid);
      const cur = out.get(sid) || { id: sid, title, count: 0 };
      cur.count++; out.set(sid, cur);
      seen++;
    }
    if (!recs.length) break;
    page++;
  }
  return { ok: true, series: [...out.values()], episodes: seen };
}
// Fallback when wanted/missing isn't available: compare each series' own counts.
function statsMissingScan (seriesList) {
  const out = [];
  for (const s of seriesList) {
    const st = s.statistics || {};
    const ec = Number(st.episodeCount) || 0, efc = Number(st.episodeFileCount) || 0;
    if (ec > 0 && efc < ec) out.push({ id: s.id, title: s.title, count: ec - efc });
  }
  return out;
}

let missJob = null, missTimer = null;
function missStatus () {
  if (!missJob) return { running: false, job: null };
  const j = missJob;
  return { running: j.status === 'running' || j.status === 'scanning', job: {
    status: j.status, phase: j.phase || '', total: j.total, index: j.index, series: j.seriesName,
    scanned: j.scanned || 0, candidates: j.candidates || 0, knownMissing: j.knownMissing || 0,
    missing: j.missing, searched: j.searched, failed: j.failed,
    startedAt: j.startedAt, log: j.log.slice(-40)
  } };
}
function missLog (icon, title, msg) { missJob.log.push({ ts: Date.now(), icon, title, msg }); if (missJob.log.length > 300) missJob.log.splice(0, missJob.log.length - 300); }
async function missStep () {
  if (!missJob || missJob.status !== 'running') return;
  if (missJob.index >= missJob.list.length) { missJob.status = 'done'; missJob.seriesName = ''; return; }
  const s = missJob.list[missJob.index++];
  missJob.seriesName = s.title;
  try {
    // 1) rescan so Sonarr's view of what's on disk is current
    const rescan = await arrCommand('sonarr', { name: 'RescanSeries', seriesId: s.id });
    if (rescan.ok && rescan.data && rescan.data.id) await waitForCommand('sonarr', rescan.data.id, 60000);

    // 2) re-read episodes and work out what's genuinely missing
    const eps = await seriesEpisodes(s.id);
    const missing = missingFrom(eps.items);
    if (!missing.length) { missLog('•', s.title, 'nothing missing'); }
    else {
      missJob.missing += missing.length;
      // 3) search only for those episodes
      const r = await arrCommand('sonarr', { name: 'EpisodeSearch', episodeIds: missing.map(e => e.id) });
      if (r.ok) { missJob.searched += missing.length; missLog('🔍', s.title, missing.length + ' missing episode' + (missing.length === 1 ? '' : 's') + ' — search queued'); }
      else { missJob.failed++; missLog('⚠', s.title, r.message || 'search failed'); }
    }
  } catch (e) { missJob.failed++; missLog('⚠', s.title, e.message || 'error'); }
  if (missJob.index >= missJob.list.length) {
    missJob.status = 'done'; missJob.seriesName = '';
    notify('jobs', '✅ Missing-episode search finished', missJob.searched + ' searches queued across ' + missJob.total + ' show(s)', 'good');
    return;
  }
  missTimer = setTimeout(missStep, Math.max(0, missJob.gapMs));
}


/* ---------- manual release search / grab ----------
   Radarr and Sonarr expose live indexer results through /release. Response shapes
   have changed across versions, so MEDIARR normalizes the fields the UI needs and
   keeps the raw download URL/token server-side. */
const releaseRouteHint = { radarr: '', sonarr: '' };
function releaseRoutes (svc) {
  const hinted = releaseRouteHint[svc];
  const all = svc === 'sonarr'
    ? ['/api/v3/release', '/api/v5/release', '/api/release']
    : ['/api/v3/release', '/api/release'];
  return hinted ? [hinted].concat(all.filter(x => x !== hinted)) : all;
}
function releaseValue (r, key, fallback) {
  const inner = r && r.release && typeof r.release === 'object' ? r.release : null;
  if (r && r[key] != null) return r[key];
  if (inner && inner[key] != null) return inner[key];
  return fallback;
}
function normalizeRelease (r, i) {
  const inner = r && r.release && typeof r.release === 'object' ? r.release : {};
  const parsed = r && r.parsedInfo && typeof r.parsedInfo === 'object' ? r.parsedInfo : {};
  const decision = r && r.decision && typeof r.decision === 'object' ? r.decision : {};
  // Sonarr v5 moved quality under parsedInfo and rejection data under decision,
  // while Radarr/Sonarr v3 expose most fields at the top level. Accept both.
  const q0 = (r && r.quality) || inner.quality || parsed.quality || {};
  const q1 = q0.quality || q0;
  const langs = releaseValue(r, 'languages', releaseValue(r, 'language', []));
  const custom = releaseValue(r, 'customFormats', []);
  const directRejected = releaseValue(r, 'rejected', null);
  const rejected = directRejected == null ? !!decision.rejected : !!directRejected;
  const rejections = releaseValue(r, 'rejections', decision.rejections || []);
  const seeders = Number(releaseValue(r, 'seeders', 0)) || 0;
  const leechers = Number(releaseValue(r, 'leechers', releaseValue(r, 'peers', 0))) || 0;
  const ageHours = Number(releaseValue(r, 'ageHours', NaN));
  const ageDays = Number(releaseValue(r, 'age', NaN));
  const guid = String(releaseValue(r, 'guid', '') || '');
  const indexerId = Number(releaseValue(r, 'indexerId', 0)) || 0;
  return {
    id: i,
    title: String(releaseValue(r, 'title', '') || ''),
    guid,
    indexerId,
    indexer: String(releaseValue(r, 'indexer', '') || ''),
    protocol: String(releaseValue(r, 'protocol', releaseValue(r, 'downloadProtocol', '')) || ''),
    size: Number(releaseValue(r, 'size', 0)) || 0,
    quality: String((q1 && (q1.name || q1.source)) || ''),
    qualityWeight: Number((r && r.qualityWeight) || (q1 && q1.weight) || 0) || 0,
    customFormatScore: Number(releaseValue(r, 'customFormatScore', 0)) || 0,
    customFormats: Array.isArray(custom) ? custom.map(x => x && (x.name || x.formatName || x)).filter(Boolean).slice(0, 12) : [],
    languages: Array.isArray(langs) ? langs.map(x => x && (x.name || x)).filter(Boolean).slice(0, 8) : (langs ? [String(langs)] : []),
    ageHours: Number.isFinite(ageHours) ? ageHours : (Number.isFinite(ageDays) ? ageDays * 24 : null),
    seeders, leechers,
    rejected,
    rejections: Array.isArray(rejections) ? rejections.map(x => String(x && (x.message || x.reason || x) || '')).filter(Boolean).slice(0, 12) : [],
    // A manual grab is identified by the cached GUID/indexer pair. Rejected
    // releases remain intentionally grabbable after the UI confirmation.
    downloadAllowed: !!(guid && indexerId)
  };
}
async function manualReleaseSearch (svc, params) {
  const cfg = readConfig()[svc];
  if (!cfg || !cfg.url || !cfg.apiKey) return { ok: false, status: 400, message: (svc === 'radarr' ? 'Radarr' : 'Sonarr') + ' is not configured' };
  const allowed = {};
  for (const k of ['movieId', 'episodeId', 'seriesId', 'seasonNumber']) {
    if (params[k] != null && params[k] !== '') {
      const n = Number(params[k]);
      if (Number.isFinite(n) && n >= 0) allowed[k] = n;
    }
  }
  if (svc === 'radarr' && !allowed.movieId) return { ok: false, status: 400, message: 'Missing Radarr movie id' };
  if (svc === 'sonarr' && !allowed.episodeId && !(allowed.seriesId && allowed.seasonNumber != null)) {
    return { ok: false, status: 400, message: 'Choose a Sonarr episode or season' };
  }
  const qs = new URLSearchParams(); Object.keys(allowed).forEach(k => qs.set(k, String(allowed[k])));
  let last = null;
  for (const base of releaseRoutes(svc)) {
    const raw = await arrRaw(svc, base + '?' + qs.toString(), 120000);
    last = raw;
    if (raw.status >= 200 && raw.status < 300 && raw.json !== undefined) {
      const un = unwrapArrList(raw.json);
      const items = un.items || (Array.isArray(raw.json) ? raw.json : null);
      if (items) {
        releaseRouteHint[svc] = base;
        const normalized = items.map(normalizeRelease).filter(x => x.title || x.guid);
        return { ok: true, path: base, items: normalized };
      }
    }
    if (raw.status && raw.status !== 404) break;
  }
  const why = last && (last.error || (last.status ? ('HTTP ' + last.status + (last.snippet ? ' — ' + last.snippet : '')) : 'no response'));
  return { ok: false, status: (last && last.status) || 502, message: 'Release search failed' + (why ? ': ' + why : '') };
}
async function manualReleaseGrab (svc, body) {
  const guid = String(body.guid || '').trim();
  const indexerId = Number(body.indexerId) || 0;
  if (!guid || !indexerId) return { ok: false, status: 400, message: 'Missing release GUID or indexer id' };
  // Only these two cache identifiers are forwarded. Arbitrary URLs or release-push
  // payloads are intentionally not accepted from the browser.
  let last = null;
  for (const base of releaseRoutes(svc)) {
    const r = await arrPost(svc, base, { guid, indexerId });
    last = r;
    if (r.ok) { releaseRouteHint[svc] = base; return { ok: true, data: r.data }; }
    if (r.status && r.status !== 404) break;
    if (!r.status) break;
  }
  return { ok: false, status: (last && last.status) || 502, message: (last && last.message) || 'Could not grab release' };
}

/* ---------- adding (server-side, version tolerant) ---------- */
// Try every known lookup route until one answers with usable results.
async function arrLookup (svc, term) {
  const n = svc === 'radarr' ? 'movie' : 'series';
  const paths = ['/api/v3/' + n + '/lookup', '/api/v1/' + n + '/lookup', '/api/' + n + '/lookup'];
  let last = null;
  for (const base of paths) {
    const raw = await arrRaw(svc, base + '?term=' + term, 30000);
    last = raw;
    if (raw.status >= 200 && raw.status < 300 && raw.json !== undefined) {
      const un = unwrapArrList(raw.json);
      if (un.items) return { ok: true, items: un.items, path: base };
      if (raw.json && typeof raw.json === 'object' && raw.json.title) return { ok: true, items: [raw.json], path: base };
    }
  }
  return { ok: false, info: last };
}
async function arrCreate (svc, body) {
  const n = svc === 'radarr' ? 'movie' : 'series';
  const paths = ['/api/v3/' + n, '/api/v1/' + n, '/api/' + n];
  let last = null;
  for (const base of paths) {
    const r = await arrPost(svc, base, body);
    if (r.ok) return { ok: true, path: base, data: r.data };
    last = r;
    // 404 means "wrong route" — keep trying. Anything else is a real error, so stop and report it.
    if (r.status && r.status !== 404) break;
    if (!r.status) break;   // network/transport failure
  }
  return { ok: false, message: (last && last.message) || 'Add failed' };
}
// Build the primary *arr lookup term from whatever id we have.
function addTerm (svc, b) {
  // Sonarr's canonical metadata source is TVDB. Prefer TVDB over IMDb whenever
  // both are available; newly-created series can exist in TVDB/SkyHook before
  // Sonarr's IMDb cross-reference is searchable.
  if (svc === 'sonarr' && b.tvdbId) return 'tvdb:' + encodeURIComponent(b.tvdbId);
  if (svc === 'radarr' && b.tmdbId) return 'tmdb:' + encodeURIComponent(b.tmdbId);
  if (b.imdbId) return 'imdb:' + encodeURIComponent(b.imdbId);
  if (b.title) return encodeURIComponent(b.title);
  return '';
}
function lookupYear (v) {
  const m = String(v == null ? '' : v).match(/\b(?:19|20)\d{2}\b/);
  return m ? Number(m[0]) : 0;
}
function cleanLookupTitle (v) {
  return String(v || '')
    .replace(/\s*[\(\[]?(?:19|20)\d{2}[\)\]]?\s*$/, '')
    .replace(/\s+/g, ' ').trim();
}
async function enrichSonarrLookup (input) {
  let b = Object.assign({}, input || {});
  b.year = lookupYear(b.year) || lookupYear(b.title) || 0;
  b.title = cleanLookupTitle(b.title) || String(b.title || '').trim();
  if (!b.tmdbId) return b;

  // TMDB cards are common in MEDIARR. Always use the TMDB id to enrich Sonarr
  // requests, even when an IMDb id was already supplied by Cinemeta.
  const [ext, tv] = await Promise.all([
    tmdbJson('/tv/' + encodeURIComponent(b.tmdbId) + '/external_ids'),
    tmdbJson('/tv/' + encodeURIComponent(b.tmdbId))
  ]);
  if (ext) {
    if (!b.tvdbId && ext.tvdb_id) b.tvdbId = Number(ext.tvdb_id) || ext.tvdb_id;
    if (!b.imdbId && ext.imdb_id) b.imdbId = ext.imdb_id;
  }
  if (tv) {
    b.canonicalTitle = cleanLookupTitle(tv.name || tv.original_name || '');
    if (!b.title) b.title = b.canonicalTitle;
    if (!b.year) b.year = lookupYear(tv.first_air_date);
  }
  return b;
}
function sonarrLookupTerms (b) {
  const out = [], seen = new Set();
  const add = (raw, kind) => {
    raw = String(raw || '').trim();
    if (!raw) return;
    const key = raw.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const colon = raw.indexOf(':');
    const term = colon > 0 && /^(tvdb|imdb)$/i.test(raw.slice(0, colon))
      ? raw.slice(0, colon).toLowerCase() + ':' + encodeURIComponent(raw.slice(colon + 1))
      : encodeURIComponent(raw);
    out.push({ term, raw, kind: kind || 'title' });
  };

  if (b.tvdbId) add('tvdb:' + b.tvdbId, 'tvdb');
  const year = lookupYear(b.year) || lookupYear(b.title);
  const canonical = cleanLookupTitle(b.canonicalTitle);
  const title = cleanLookupTitle(b.title);
  // Title+year disambiguates remakes/revivals such as A Different World (2026).
  if (canonical && year) add(canonical + ' ' + year, 'title-year');
  if (title && year) add(title + ' ' + year, 'title-year');
  if (canonical) add(canonical, 'title');
  if (title) add(title, 'title');
  // IMDb remains a useful fallback, but it is intentionally after TVDB/title.
  if (b.imdbId) add('imdb:' + b.imdbId, 'imdb');
  return out;
}
function sonarrHitScore (x, b) {
  let score = 0;
  if (b.tvdbId && String(x.tvdbId || '') === String(b.tvdbId)) score += 1200;
  if (b.imdbId && String(x.imdbId || '').toLowerCase() === String(b.imdbId).toLowerCase()) score += 900;
  if (b.tmdbId && String(x.tmdbId || '') === String(b.tmdbId)) score += 800;

  const wanted = [b.canonicalTitle, b.title].map(cleanLookupTitle).map(normTitle).filter(Boolean);
  const got = [x.title, x.sortTitle]
    .concat(Array.isArray(x.alternateTitles) ? x.alternateTitles.map(a => typeof a === 'string' ? a : (a && a.title) || '') : [])
    .map(cleanLookupTitle).map(normTitle).filter(Boolean);
  let titleScore = 0;
  for (const w of wanted) for (const g of got) {
    if (w === g) titleScore = Math.max(titleScore, 240);
    else if (w && g && (w.startsWith(g + ' ') || g.startsWith(w + ' '))) titleScore = Math.max(titleScore, 110);
    else if (w.length >= 5 && g.length >= 5 && (w.includes(g) || g.includes(w))) titleScore = Math.max(titleScore, 60);
  }
  score += titleScore;

  const wantYear = lookupYear(b.year) || lookupYear(b.title);
  const gotYear = Number(x.year) || lookupYear(x.firstAired) || lookupYear(x.premiered);
  if (wantYear && gotYear) score += wantYear === gotYear ? 180 : -120;
  return score;
}
function pickSonarrHit (items, b) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return null;
  return list.map((x, i) => ({ x, i, score: sonarrHitScore(x, b) }))
    .sort((a, z) => z.score - a.score || a.i - z.i)[0].x;
}
function mergeSonarrResults (into, items) {
  for (const x of (Array.isArray(items) ? items : [])) {
    const key = x.tvdbId ? ('tvdb:' + x.tvdbId)
      : x.imdbId ? ('imdb:' + String(x.imdbId).toLowerCase())
      : ('title:' + normTitle(x.title) + ':' + (Number(x.year) || 0));
    if (!into.some(y => y._lookupKey === key)) into.push(Object.assign({ _lookupKey: key }, x));
  }
}
async function sonarrLookupBest (input) {
  const b = await enrichSonarrLookup(input);
  const terms = sonarrLookupTerms(b);
  let merged = [], anyOk = false, lastInfo = null;
  for (const t of terms) {
    const r = await arrLookup('sonarr', t.term);
    if (!r.ok) { lastInfo = r.info || lastInfo; continue; }
    anyOk = true;
    mergeSonarrResults(merged, r.items);
    if (!r.items.length) continue;
    const hit = pickSonarrHit(merged, b);
    const score = hit ? sonarrHitScore(hit, b) : 0;
    // Exact external-id or exact title+year matches are authoritative; avoid
    // extra SkyHook calls once one has been found.
    if (score >= 400) return { ok: true, items: merged.map(stripLookupKey), hit: stripLookupKey(hit), query: b, tried: terms.slice(0, terms.indexOf(t) + 1) };
  }
  const hit = pickSonarrHit(merged, b);
  return anyOk
    ? { ok: true, items: merged.map(stripLookupKey), hit: hit ? stripLookupKey(hit) : null, query: b, tried: terms }
    : { ok: false, items: [], hit: null, query: b, tried: terms, info: lastInfo };
}
function stripLookupKey (x) {
  if (!x) return x;
  const y = Object.assign({}, x); delete y._lookupKey; return y;
}
// One place that adds a movie/series. Returns a plain, honest result for the UI.
async function addToArr (b, me, req, opts) {
  const quiet = !!(opts && opts.quiet);
  const t = String(b.type || 'movie').toLowerCase();
  const isMovie = t !== 'series' && t !== 'tv' && t !== 'show';
  const svc = isMovie ? 'radarr' : 'sonarr';
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) return { status: 400, body: { ok: false, message: (isMovie ? 'Radarr' : 'Sonarr') + ' is not configured in Settings' } };
  if (me && !addAllowed(me, svc)) return { status: 403, body: { ok: false, message: addDeniedMessage(svc) } };
  if (me && me.role !== 'admin' && me.dailyLimit > 0 && addsTodayCount(me.username) >= me.dailyLimit) {
    return { status: 429, body: { ok: false, message: 'Daily add limit reached (' + me.dailyLimit + ')' } };
  }
  let look, list, hit;
  if (!isMovie) {
    look = await sonarrLookupBest(b);
    b = look.query || b;
    if (!look.ok) {
      const i = look.info || {};
      const why = i.error ? i.error : i.status ? ('HTTP ' + i.status + (i.snippet ? ' — ' + i.snippet : '')) : 'no response';
      logError('sonarr:lookup', why, 'terms=' + (look.tried || []).map(x => x.raw).join(' | '));
      return { status: 502, body: { ok: false, message: 'Sonarr lookup failed (' + why + ')' } };
    }
    list = look.items || [];
    hit = look.hit || null;
  } else {
    const term = addTerm(svc, b);
    if (!term) return { status: 400, body: { ok: false, message: 'Nothing to look up — no id or title supplied' } };
    look = await arrLookup(svc, term);
    if (!look.ok) {
      const i = look.info || {};
      const why = i.error ? i.error : i.status ? ('HTTP ' + i.status + (i.snippet ? ' — ' + i.snippet : '')) : 'no response';
      logError(svc + ':lookup', why, 'term=' + term);
      return { status: 502, body: { ok: false, message: 'Radarr lookup failed (' + why + ')' } };
    }
    list = look.items;
    if (b.imdbId) hit = list.find(x => String(x.imdbId || '').toLowerCase() === String(b.imdbId).toLowerCase());
    if (!hit && b.tmdbId) hit = list.find(x => String(x.tmdbId) === String(b.tmdbId));
    if (!hit) hit = list[0];
  }
  if (!list.length || !hit) return { status: 404, body: { ok: false, message: 'No match found in ' + (isMovie ? 'Radarr' : 'Sonarr') + (!isMovie && b.year ? ' for ' + (b.title || 'that series') + ' (' + b.year + ')' : '') } };
  if (hit.id) {
    if (b.tmdbId) rememberExt(isMovie ? 'movie' : 'series', b.tmdbId, hit.imdbId || b.imdbId || '', hit.tvdbId || b.tvdbId || null);
    return { status: 200, body: { ok: true, added: false, alreadyInLibrary: true, id: hit.id, title: hit.title, message: 'Already in your library' } };
  }
  const body = isMovie
    ? Object.assign({}, hit, {
        qualityProfileId: Number(b.qualityProfileId || cfg.qualityProfileId) || 1,
        rootFolderPath: b.rootFolderPath || cfg.rootFolderPath,
        monitored: b.monitored !== false,
        minimumAvailability: b.minimumAvailability || 'released',
        addOptions: { searchForMovie: b.search !== false }
      })
    : Object.assign({}, hit, {
        qualityProfileId: Number(b.qualityProfileId || cfg.qualityProfileId) || 1,
        rootFolderPath: b.rootFolderPath || cfg.rootFolderPath,
        monitored: b.monitored !== false, seasonFolder: true,
        addOptions: { monitor: b.monitor || 'all', searchForMissingEpisodes: b.search !== false }
      });
  if (!isMovie) {
    if (b.seriesType) body.seriesType = String(b.seriesType);
    if (b.seasonFolder != null) body.seasonFolder = b.seasonFolder !== false;
    if (b.languageProfileId != null && Number(b.languageProfileId)) body.languageProfileId = Number(b.languageProfileId);
  }
  if (isMovie) {
    // a movie MEDIARR kept after a cleanup goes back in its own folder, so Radarr finds the file that's there
    const k = keptMovies.find({ tmdbId: hit.tmdbId || b.tmdbId, imdbId: hit.imdbId || b.imdbId });
    if (k && k.path && !b.rootFolderPath) { body.path = k.path; body.rootFolderPath = k.rootFolderPath || String(k.path).replace(/[\\/]+[^\\/]+[\\/]*$/, '') || body.rootFolderPath; }
  }
  if (!body.rootFolderPath) return { status: 400, body: { ok: false, message: 'No root folder set for ' + svc + ' — pick one in Settings' } };
  const created = await arrCreate(svc, body);
  if (!created.ok) { logError(svc + ':add', created.message, 'title=' + (hit.title || b.title || '')); return { status: 502, body: { ok: false, message: created.message } }; }
  if (isMovie && created.data) keptMovies.sync([created.data]);   // Radarr has it again
  if (created.data && created.data.id) upsertLibCacheItem(svc, created.data);
  if (svc === 'sonarr') scheduleLibraryReconcile('sonarr', 1500);
  invalidateLive(svc);
  realtimePush('arr.added', { service: svc, title: (created.data && created.data.title) || hit.title || b.title || '', user: me && me.username || '', id: created.data && created.data.id || null });
  if (me) logAdd({ ts: Date.now(), username: me.username, role: me.role, service: svc, type: isMovie ? 'movie' : 'series', title: hit.title, year: hit.year || '', ip: clientIp(req) });
  const mediaItem = Object.assign({}, hit, created.data && created.data.id ? created.data : {});
  if (!quiet) notify('added', (isMovie ? '🎬 ' : '📺 ') + hit.title + (hit.year ? ' (' + hit.year + ')' : ''),
    'Added to ' + (isMovie ? 'Radarr' : 'Sonarr') + (me ? ' by ' + me.username : ''), 'good', { svc, item: mediaItem });
  if (b.tmdbId) rememberExt(isMovie ? 'movie' : 'series', b.tmdbId, hit.imdbId || b.imdbId || '', hit.tvdbId || b.tvdbId || null);
  const madeId = created.data && created.data.id;
  return { status: 201, item: mediaItem, body: { ok: true, added: true, id: madeId || null, title: (created.data && created.data.title) || hit.title, year: hit.year || '', service: svc, message: 'Added to ' + (isMovie ? 'Radarr' : 'Sonarr') } };
}

// Season / episode monitoring, routed through the server so it works on any Sonarr version.
async function episodeMonitor (episodeIds, monitored) {
  const body = { episodeIds: episodeIds.map(Number).filter(Boolean), monitored: !!monitored };
  if (!body.episodeIds.length) return { ok: true, skipped: true };
  let last = null;
  for (const base of ['/api/v3/episode/monitor', '/api/v1/episode/monitor', '/api/episode/monitor']) {
    const r = await arrPut('sonarr', base, body);
    if (r.ok) return { ok: true };
    last = r;
    if (r.status && r.status !== 404) break;
    if (!r.status) break;
  }
  return { ok: false, message: (last && last.message) || 'Could not update episode monitoring' };
}
async function seasonMonitor (seriesId, seasonNumber, monitored) {
  const got = await arrItem('sonarr', seriesId);
  if (!got.ok) return { ok: false, message: 'Could not read the series from Sonarr' };
  const series = got.item;
  (series.seasons || []).forEach(s => { if (Number(s.seasonNumber) === Number(seasonNumber)) s.monitored = !!monitored; });
  if (!series.path) return { ok: false, message: 'This series has no path set in Sonarr' };
  let last = null;
  for (const c of [got.base + seriesId, '/api/v3/series/' + seriesId, '/api/v1/series/' + seriesId, '/api/series/' + seriesId]) {
    const r = await arrPut('sonarr', c, series);
    if (r.ok) return { ok: true, series: r.data || series };
    last = r;
    if (r.status && r.status !== 404) break;
    if (!r.status) break;
  }
  return { ok: false, message: (last && last.message) || 'Could not update the season' };
}
// Episodes for a series, any API version.
async function seriesEpisodes (seriesId) {
  for (const base of ['/api/v3/episode?seriesId=', '/api/v1/episode?seriesId=', '/api/episode?seriesId=']) {
    const raw = await arrRaw('sonarr', base + seriesId, 30000);
    if (raw.status >= 200 && raw.status < 300 && raw.json !== undefined) {
      const un = unwrapArrList(raw.json);
      if (un.items) return { ok: true, items: un.items };
    }
  }
  return { ok: false, items: [] };
}

async function arrPut (svc, subPath, bodyObj) {
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) return { ok: false, message: svc + ' is not configured' };
  try {
    const body = Buffer.from(JSON.stringify(bodyObj));
    const up = await upstream(normUrl(cfg.url) + subPath, { method: 'PUT', headers: { 'X-Api-Key': cfg.apiKey, 'Content-Type': 'application/json', 'Content-Length': body.length }, body, timeout: 60000 });
    const txt = up.body ? up.body.toString('utf8') : '';
    if (up.status >= 400) {
      let msg = 'HTTP ' + up.status;
      try { const j = JSON.parse(txt); if (Array.isArray(j) && j[0]) msg = j[0].errorMessage || j[0].message || msg; else if (j.message) msg = j.message; } catch (e) {}
      return { ok: false, status: up.status, message: msg };
    }
    let data = null; try { data = JSON.parse(txt); } catch (e) {}
    return { ok: true, data };
  } catch (e) { return { ok: false, message: e.message }; }
}
// Fetch one item by id, trying each API route.
async function arrItem (svc, id) {
  const n = svc === 'radarr' ? 'movie' : 'series';
  for (const base of ['/api/v3/' + n + '/', '/api/v1/' + n + '/', '/api/' + n + '/']) {
    const raw = await arrRaw(svc, base + id, 30000);
    if (raw.status >= 200 && raw.status < 300 && raw.json && typeof raw.json === 'object' && (raw.json.id || raw.json.title)) {
      return { ok: true, item: raw.json, base };
    }
  }
  return { ok: false };
}
/* Update an existing movie/series. Radarr & Sonarr key the location off `path`, not
   `rootFolderPath` — changing only the latter is what produces "path is not updated". */
// Details of the file Radarr has on disk (path, codecs, audio, size, languages, quality).
async function movieFileInfo (movieId) {
  const got = await arrItem('radarr', movieId);
  if (!got.ok) return { ok: false, message: 'Could not read the movie from Radarr' };
  const mv = got.item;
  let f = mv.movieFile || null;
  if (mv.kept) return movieFileInfoOf(mv, f);
  if (!f && mv.hasFile) {
    for (const base of ['/api/v3/moviefile?movieId=', '/api/v1/moviefile?movieId=', '/api/moviefile?movieId=']) {
      const raw = await arrRaw('radarr', base + movieId, 30000);
      if (raw.status >= 200 && raw.status < 300 && raw.json !== undefined) {
        const un = unwrapArrList(raw.json);
        if (un.items && un.items.length) { f = un.items[0]; break; }
      }
    }
  }
  return movieFileInfoOf(mv, f);
}
// the file details from a movie and its file (Radarr's, or the copy MEDIARR kept after a cleanup)
function movieFileInfoOf (mv, f) {
  const langNames = x => {
    const l = [];
    if (Array.isArray(x)) for (const v of x) { if (v) l.push(v.name || v); }
    else if (x) l.push(x.name || x);
    return [...new Set(l.filter(v => typeof v === 'string' && v))];
  };
  const out = {
    ok: true,
    hasFile: !!(mv.hasFile || f),
    path: mv.path || '',
    rootFolderPath: mv.rootFolderPath || '',
    monitored: !!mv.monitored,
    sizeOnDisk: Number(mv.sizeOnDisk) || (f ? Number(f.size) || 0 : 0)
  };
  if (f) {
    const mi = f.mediaInfo || {};
    out.file = {
      relativePath: f.relativePath || '',
      fullPath: f.path || '',
      size: Number(f.size) || 0,
      dateAdded: f.dateAdded || '',
      quality: (f.quality && f.quality.quality && f.quality.quality.name) || '',
      releaseGroup: f.releaseGroup || '',
      edition: f.edition || '',
      languages: langNames(f.languages || f.language),
      video: {
        codec: mi.videoCodec || '',
        dynamicRange: mi.videoDynamicRange || mi.videoDynamicRangeType || '',
        bitDepth: mi.videoBitDepth || null,
        bitrate: Number(mi.videoBitrate) || 0,
        fps: mi.videoFps || null,
        resolution: mi.resolution || ((mi.width && mi.height) ? (mi.width + 'x' + mi.height) : ''),
        scanType: mi.scanType || ''
      },
      audio: {
        codec: mi.audioCodec || '',
        channels: mi.audioChannels || null,
        bitrate: Number(mi.audioBitrate) || 0,
        languages: String(mi.audioLanguages || '').split('/').map(x => x.trim()).filter(Boolean),
        streams: mi.audioStreamCount || null
      },
      subtitles: String(mi.subtitles || '').split('/').map(x => x.trim()).filter(Boolean),
      runtime: mi.runTime || ''
    };
  }
  return out;
}


/* ---------- unified media detail ---------- */
function mediaTitleKey (v) {
  return String(v || '').toLowerCase().replace(/\(\d{4}\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function mediaGuidIds (m) {
  const out = { imdbId: '', tmdbId: null, tvdbId: null };
  const vals = [];
  if (m && m.guid) vals.push(m.guid);
  for (const g of (m && Array.isArray(m.Guid) ? m.Guid : [])) if (g && g.id) vals.push(g.id);
  for (const raw of vals) {
    const x = String(raw || '');
    let z = x.match(/imdb:\/\/(tt\d+)/i); if (z) out.imdbId = z[1];
    z = x.match(/tmdb:\/\/(\d+)/i); if (z) out.tmdbId = Number(z[1]);
    z = x.match(/tvdb:\/\/(\d+)/i); if (z) out.tvdbId = Number(z[1]);
  }
  return out;
}
async function findArrMediaForDetail (svc, q) {
  const cfg = readConfig()[svc];
  const configured = !!(cfg.url && cfg.apiKey);
  if (!configured) return { configured: false, inLibrary: false, item: null };

  let imdbId = String(q.imdbId || '').trim();
  let tmdbId = q.tmdbId ? Number(q.tmdbId) : null;
  let tvdbId = q.tvdbId ? Number(q.tvdbId) : null;
  if (svc === 'sonarr' && tmdbId && !imdbId && !tvdbId) {
    try {
      const ext = await resolveExt('series', tmdbId);
      imdbId = ext.imdbId || '';
      tvdbId = ext.tvdbId ? Number(ext.tvdbId) : null;
    } catch (_) {}
  }

  const titleKey = mediaTitleKey(q.title);
  const year = Number(q.year) || 0;
  const matches = x => {
    if (!x) return false;
    if (q.arrId && Number(x.id) === Number(q.arrId)) return true;
    if (imdbId && x.imdbId && String(x.imdbId).toLowerCase() === imdbId.toLowerCase()) return true;
    if (svc === 'radarr' && tmdbId && String(x.tmdbId || '') === String(tmdbId)) return true;
    if (svc === 'sonarr' && tvdbId && String(x.tvdbId || '') === String(tvdbId)) return true;
    if (titleKey && mediaTitleKey(x.title) === titleKey && (!year || !x.year || Number(x.year) === year)) return true;
    return false;
  };

  let slim = null;
  const cached = readLibCache()[svc];
  if (cached && Array.isArray(cached.items)) slim = cached.items.find(matches) || null;
  let raw = null;
  if (q.arrId) {
    const got = await arrItem(svc, Number(q.arrId));
    if (got.ok) raw = got.item;
  } else if (slim && slim.id) {
    const got = await arrItem(svc, Number(slim.id));
    if (got.ok) raw = got.item;
  }
  if (!raw) {
    const all = await arrListAll(svc, svc === 'radarr' ? '/api/v3/movie' : '/api/v3/series');
    if (all.ok) raw = all.items.find(matches) || null;
  }
  if (!raw && svc === 'radarr') {
    // not in Radarr any more, but kept by MEDIARR after a cleanup: its file is still there
    const k = keptMovies.find({ tmdbId, imdbId }) || (titleKey ? keptMovies.list().find(m => matches(Object.assign({}, m, { id: null }))) : null);
    if (k) { raw = keptMovies.asRadarrItem(k); if (!imdbId) imdbId = k.imdbId || ''; if (!tmdbId) tmdbId = k.tmdbId || null; }
  }
  return { configured, inLibrary: !!raw, item: raw, imdbId, tmdbId, tvdbId };
}
async function sonarrFileSummary (seriesId) {
  const eps = await seriesEpisodes(seriesId);
  const items = eps.items || [];
  const now = Date.now();
  const aired = items.filter(e => e.airDateUtc && new Date(e.airDateUtc).getTime() <= now);
  const future = items.filter(e => Number(e.seasonNumber) > 0 && e.airDateUtc && new Date(e.airDateUtc).getTime() > now).sort((a,b)=>new Date(a.airDateUtc)-new Date(b.airDateUtc));
  const real = items.filter(e => Number(e.seasonNumber) > 0);
  const seasons = new Map();
  for (const e of real) {
    const sn = Number(e.seasonNumber) || 0;
    const cur = seasons.get(sn) || { seasonNumber: sn, episodes: 0, downloaded: 0, monitored: 0, missing: 0 };
    cur.episodes++;
    if (e.hasFile) cur.downloaded++;
    if (e.monitored) cur.monitored++;
    if (e.monitored && !e.hasFile && e.airDateUtc && new Date(e.airDateUtc).getTime() <= now) cur.missing++;
    seasons.set(sn, cur);
  }

  let files = [];
  for (const base of ['/api/v3/episodefile?seriesId=', '/api/v1/episodefile?seriesId=', '/api/episodefile?seriesId=']) {
    const raw = await arrRaw('sonarr', base + seriesId, 30000);
    if (raw.status >= 200 && raw.status < 300 && raw.json !== undefined) {
      const un = unwrapArrList(raw.json);
      if (un.items) { files = un.items; break; }
    }
  }
  const uniq = a => [...new Set(a.filter(Boolean).map(String))];
  const quality = [], video = [], audio = [], dynamicRange = [], subtitles = [], languages = [];
  let size = 0;
  for (const f of files) {
    size += Number(f.size) || 0;
    const mi = f.mediaInfo || {};
    quality.push(f.quality && f.quality.quality && f.quality.quality.name);
    video.push(mi.videoCodec);
    audio.push(mi.audioCodec);
    dynamicRange.push(mi.videoDynamicRange || mi.videoDynamicRangeType);
    String(mi.subtitles || '').split('/').map(x=>x.trim()).filter(Boolean).forEach(x=>subtitles.push(x));
    for (const l of (Array.isArray(f.languages) ? f.languages : [])) languages.push(l && (l.name || l));
  }
  const epsByFile = new Map();
  for (const e of real) {
    const fid = Number(e.episodeFileId) || 0;
    if (!fid) continue;
    const list = epsByFile.get(fid) || [];
    list.push({
      seasonNumber: Number(e.seasonNumber) || 0,
      episodeNumber: Number(e.episodeNumber) || 0,
      title: e.title || ''
    });
    epsByFile.set(fid, list);
  }
  const playable = files.map(f => {
    const fe = (epsByFile.get(Number(f.id) || 0) || []).sort((a,b)=>a.seasonNumber-b.seasonNumber || a.episodeNumber-b.episodeNumber);
    return {
      id: Number(f.id) || null,
      relativePath: f.relativePath || '',
      fullPath: f.path || '',
      size: Number(f.size) || 0,
      seasonNumber: Number(f.seasonNumber) || (fe[0] && fe[0].seasonNumber) || 0,
      episodes: fe
    };
  }).sort((a,b)=>a.seasonNumber-b.seasonNumber || ((a.episodes[0]&&a.episodes[0].episodeNumber)||0)-((b.episodes[0]&&b.episodes[0].episodeNumber)||0));
  return {
    episodes: {
      total: real.length,
      downloaded: real.filter(e=>e.hasFile).length,
      monitored: real.filter(e=>e.monitored).length,
      missing: aired.filter(e=>Number(e.seasonNumber)>0 && e.monitored && !e.hasFile).length,
      unaired: future.length,
      next: future[0] ? {
        seasonNumber: future[0].seasonNumber, episodeNumber: future[0].episodeNumber,
        title: future[0].title || '', airDateUtc: future[0].airDateUtc
      } : null,
      items: real.map(e => ({
        id: Number(e.id) || null,
        seasonNumber: Number(e.seasonNumber) || 0,
        episodeNumber: Number(e.episodeNumber) || 0,
        title: e.title || '',
        overview: String(e.overview || '').slice(0, 1000),
        airDateUtc: e.airDateUtc || '',
        monitored: !!e.monitored,
        hasFile: !!e.hasFile,
        episodeFileId: Number(e.episodeFileId) || null
      })).sort((a,b)=>a.seasonNumber-b.seasonNumber || a.episodeNumber-b.episodeNumber)
    },
    seasons: [...seasons.values()].sort((a,b)=>a.seasonNumber-b.seasonNumber),
    files: {
      count: files.length, size,
      qualities: uniq(quality), videoCodecs: uniq(video), audioCodecs: uniq(audio),
      dynamicRanges: uniq(dynamicRange), subtitles: uniq(subtitles), languages: uniq(languages),
      playable
    }
  };
}
function mediaSourceConfigured () {
  const cfg = readConfig().webdav || {};
  if (cfg.source === 'local') return !!cfg.localPath;
  return !!(cfg.url && cfg.username);
}
function slashMediaPath (v) { return String(v || '').replace(/\\/g, '/').replace(/\/+$/g, ''); }
function stripMediaRoot (full, root) {
  const f = slashMediaPath(full), r = slashMediaPath(root);
  if (!f || !r) return '';
  const fl = f.toLowerCase(), rl = r.toLowerCase();
  if (fl === rl) return '';
  if (!fl.startsWith(rl + '/')) return '';
  return f.slice(r.length + 1);
}
function pathStartsRoot (full, root) {
  const f = slashMediaPath(full), r = slashMediaPath(root);
  if (!f || !r) return '';
  const fl = f.toLowerCase(), rl = r.toLowerCase();
  if (fl === rl) return '';
  if (!fl.startsWith(rl + '/')) return '';
  return f.slice(r.length + 1);
}
function mappedPlaybackCandidates (fullPath, service) {
  const rules = normalizePathMappings(readConfig().playback && readConfig().playback.pathMappings);
  const out = [];
  for (const m of rules) {
    if (!m.enabled || (m.service !== 'all' && m.service !== service)) continue;
    const rest = pathStartsRoot(fullPath, m.arrRoot);
    if (!rest) continue;
    const rel = [m.targetPrefix, rest].filter(Boolean).join('/');
    out.push({ path: safeSegments(rel).join('/'), kind: 'mapping', mapping: m.name || (m.arrRoot + ' → ' + (m.targetPrefix || '/')), mappingId: m.id });
  }
  return out;
}
function playbackCandidateDetails (fullPath, relativePath, itemPath, rootFolderPath, service) {
  const out = [], seen = new Set();
  const add = (v, kind, mapping, mappingId) => {
    const clean = safeSegments(slashMediaPath(v)).join('/');
    if (!clean || seen.has(clean)) return;
    const ext = (clean.split('.').pop() || '').toLowerCase();
    if (!VIDEO_EXT.includes(ext)) return;
    seen.add(clean); out.push({ path: clean, kind: kind || 'automatic', mapping: mapping || '', mappingId: mappingId || '' });
  };
  for (const x of mappedPlaybackCandidates(fullPath, service)) add(x.path, x.kind, x.mapping, x.mappingId);

  add(stripMediaRoot(fullPath, rootFolderPath), 'arr-root-relative');
  const itemRel = stripMediaRoot(itemPath, rootFolderPath);
  if (itemRel && relativePath) add(itemRel + '/' + slashMediaPath(relativePath), 'item-relative');

  const itemFolder = slashMediaPath(itemPath).split('/').filter(Boolean).pop() || '';
  if (itemFolder && relativePath) add(itemFolder + '/' + slashMediaPath(relativePath), 'folder-relative');

  const rootName = slashMediaPath(rootFolderPath).split('/').filter(Boolean).pop() || '';
  if (rootName && itemRel && relativePath) add(rootName + '/' + itemRel + '/' + slashMediaPath(relativePath), 'parent-root');

  add(fullPath, 'absolute-as-relative');
  add(relativePath, 'file-relative');
  return out;
}
function playbackPathCandidates (fullPath, relativePath, itemPath, rootFolderPath, service) {
  return playbackCandidateDetails(fullPath, relativePath, itemPath, rootFolderPath, service).map(x=>x.path);
}
function mediaFileName (v, fallback) {
  const p = slashMediaPath(v), bits = p.split('/').filter(Boolean);
  return bits.pop() || fallback || 'Media';
}
function localPlayablePath (candidates) {
  for (const rel of candidates) {
    const file = localTarget(rel);
    if (!file) continue;
    try {
      const st = fs.statSync(file);
      if (st.isFile()) return rel;
    } catch (_) {}
  }
  return '';
}
function episodePlayLabel (x) {
  const eps = Array.isArray(x.episodes) ? x.episodes : [];
  if (!eps.length) return x.seasonNumber ? ('Season ' + x.seasonNumber) : 'Episode';
  const first = eps[0], last = eps[eps.length - 1];
  const pad = n => String(Number(n) || 0).padStart(2, '0');
  const code = eps.length > 1
    ? ('S' + pad(first.seasonNumber) + 'E' + pad(first.episodeNumber) + '-E' + pad(last.episodeNumber))
    : ('S' + pad(first.seasonNumber) + 'E' + pad(first.episodeNumber));
  const title = eps.length === 1 && first.title ? (' · ' + first.title) : '';
  return code + title;
}
function localCandidateExists (rel) {
  const file = localTarget(rel);
  if (!file) return false;
  try { return fs.statSync(file).isFile(); } catch (_) { return false; }
}
async function mediaRelativeExists (rel) {
  if (isLocalSource()) return localCandidateExists(rel);
  const cfg = readConfig().webdav || {};
  if (!cfg.url || !cfg.username) return false;
  try {
    const up = await upstream(webdavTarget(cfg, rel), {
      method: 'PROPFIND',
      headers: { Authorization: webdavAuthHeader(cfg), Depth: '0', 'Content-Type': 'application/xml', Accept: 'application/xml' },
      timeout: 12000
    });
    return up.status >= 200 && up.status < 300;
  } catch (_) { return false; }
}
function watchMetaForItem (type, base, arr, tmdb, plex, x) {
  const ep = Array.isArray(x.episodes) && x.episodes.length ? x.episodes[0] : null;
  const poster = (tmdb && tmdb.poster) || (plex && plex.art) || '';
  return {
    type: type === 'series' ? 'episode' : 'movie',
    title: type === 'series' ? ((ep && ep.title) || x.label || arr.title || base.title || '') : (arr.title || base.title || x.label || ''),
    show: type === 'series' ? (arr.title || base.title || '') : '',
    season: ep ? ep.seasonNumber : null,
    episode: ep ? ep.episodeNumber : null,
    year: arr.year || base.year || '',
    poster,
    imdbId: base.imdbId || '',
    tmdbId: base.tmdbId || null,
    tvdbId: base.tvdbId || null
  };
}
async function resolveUnifiedPlayback (type, service, found, media, tv, base, arr, tmdb, plex, me) {
  const cfg = readConfig().webdav || {};
  const source = cfg.source === 'local' ? 'local' : 'webdav';
  const configured = mediaSourceConfigured();
  const result = {
    configured, source, sourceLabel: source === 'local' ? 'Local folder' : 'WebDAV',
    sourceRoot: source === 'local' ? (cfg.localPath || '') : (cfg.folder || '/'),
    available: false, items: [], mappings: normalizePathMappings(readConfig().playback && readConfig().playback.pathMappings),
    resolverVersion: 2
  };
  if (!configured || !found || !found.inLibrary || !found.item) return result;

  const itemPath = found.item.path || '', root = found.item.rootFolderPath || '';
  const inputs = [];
  if (type === 'movie' && media && media.hasFile && media.file) {
    inputs.push({
      fileId: media.file.id || null,
      relativePath: media.file.relativePath || '',
      fullPath: media.file.fullPath || '',
      name: mediaFileName(media.file.fullPath || media.file.relativePath, found.item.title || 'Movie'),
      label: found.item.title || 'Movie',
      episodes: []
    });
  } else if (type === 'series' && tv && tv.files && Array.isArray(tv.files.playable)) {
    for (const f of tv.files.playable) inputs.push({
      fileId: f.id || null,
      relativePath: f.relativePath || '', fullPath: f.fullPath || '',
      name: mediaFileName(f.fullPath || f.relativePath, 'Episode'),
      label: episodePlayLabel(f), seasonNumber: f.seasonNumber || 0, episodes: f.episodes || []
    });
  }

  for (const x of inputs) {
    const candidates = playbackCandidateDetails(x.fullPath, x.relativePath, itemPath, root, service);
    let chosen = null, verified = false;
    if (source === 'local') {
      for (const cand of candidates) {
        cand.exists = localCandidateExists(cand.path);
        if (!chosen && cand.exists) { chosen = cand; verified = true; }
      }
    } else {
      // WebDAV verification is intentionally deferred so a TV detail page does not
      // issue one network PROPFIND per episode. The diagnostics/test endpoints verify on demand.
      chosen = candidates[0] || null;
      for (const cand of candidates) cand.exists = null;
    }
    if (!chosen) continue;
    const meta = watchMetaForItem(type, base, arr, tmdb, plex, x);
    const progress = me ? watchProgressForPath(me.username, chosen.path) : null;
    result.items.push({
      fileId: x.fileId || null,
      path: chosen.path,
      name: x.name || chosen.path.split('/').pop(),
      label: x.label || x.name || chosen.path.split('/').pop(),
      seasonNumber: x.seasonNumber || 0,
      episodes: x.episodes || [],
      meta,
      progress: progress ? { position: progress.position, duration: progress.duration, progressPct: progress.progressPct, updatedAt: progress.updatedAt } : null,
      resolver: {
        arrPath: x.fullPath || '',
        arrRoot: root,
        selected: chosen.path,
        selectedKind: chosen.kind,
        mapping: chosen.mapping || '',
        verified,
        candidates
      }
    });
  }
  result.available = result.items.length > 0;
  return result;
}
async function plexMediaAvailability (q) {
  const cfg = readConfig().plex;
  if (!cfg.url || !cfg.token) return { configured: false, available: false };
  const title = String(q.title || '').trim();
  if (!title) return { configured: true, available: false };
  const base = normUrl(cfg.url);
  let results = [];
  const attempts = [
    base + '/search?query=' + encodeURIComponent(title),
    base + '/hubs/search?query=' + encodeURIComponent(title) + '&limit=30&includeCollections=0&includeExternalMedia=0'
  ];
  for (const url of attempts) {
    const r = await plexJson(url, cfg.token);
    if (!r.ok) continue;
    const mc = (r.data || {}).MediaContainer || {};
    if (Array.isArray(mc.Metadata)) results.push.apply(results, mc.Metadata);
    for (const h of (mc.Hub || [])) if (Array.isArray(h.Metadata)) results.push.apply(results, h.Metadata);
    if (results.length) break;
  }
  const want = q.type === 'series' ? 'show' : 'movie';
  const titleKey = mediaTitleKey(title), year = Number(q.year) || 0;
  const score = m => {
    let n = 0; const ids = mediaGuidIds(m);
    if (q.imdbId && ids.imdbId && String(q.imdbId).toLowerCase() === ids.imdbId.toLowerCase()) n += 100;
    if (q.tmdbId && ids.tmdbId && String(q.tmdbId) === String(ids.tmdbId)) n += 100;
    if (q.tvdbId && ids.tvdbId && String(q.tvdbId) === String(ids.tvdbId)) n += 100;
    if (!m.type || m.type === want) n += 20;
    if (mediaTitleKey(m.title) === titleKey) n += 30;
    if (year && Number(m.year) === year) n += 10;
    return n;
  };
  results = results.filter(m => !m.type || m.type === want);
  results.sort((a,b)=>score(b)-score(a));
  const hit = results[0];
  if (!hit || score(hit) < 30) return { configured: true, available: false };

  let machineIdentifier = '';
  try {
    const ident = await plexJson(base + '/identity', cfg.token);
    machineIdentifier = String((((ident.data || {}).MediaContainer || {}).machineIdentifier) || '');
  } catch (_) {}
  const key = hit.key || (hit.ratingKey ? '/library/metadata/' + hit.ratingKey : '');
  const webUrl = machineIdentifier && key
    ? 'https://app.plex.tv/desktop/#!/server/' + encodeURIComponent(machineIdentifier) + '/details?key=' + encodeURIComponent(key)
    : '';
  const thumb = hit.thumb || '';
  return {
    configured: true, available: true,
    ratingKey: hit.ratingKey || '', key, title: hit.title || title, year: hit.year || '',
    type: hit.type || want, viewCount: Number(hit.viewCount) || 0, viewOffset: Number(hit.viewOffset) || 0,
    duration: Number(hit.duration) || 0, webUrl,
    art: thumb ? ('/api/plex/img?h=pms&p=' + encodeURIComponent(thumb)) : '',
    ids: mediaGuidIds(hit)
  };
}
async function unifiedMediaDetail (q, me) {
  const type = q.type === 'series' || q.type === 'tv' || q.type === 'show' ? 'series' : 'movie';
  const svc = type === 'movie' ? 'radarr' : 'sonarr';
  const base = {
    type, service: svc, title: String(q.title || '').slice(0, 300), year: Number(q.year) || null,
    imdbId: String(q.imdbId || '').trim(), tmdbId: q.tmdbId ? Number(q.tmdbId) : null, tvdbId: q.tvdbId ? Number(q.tvdbId) : null
  };

  const found = await findArrMediaForDetail(svc, Object.assign({}, base, { arrId: Number(q.arrId) || null }));
  if (!base.imdbId && found.imdbId) base.imdbId = found.imdbId;
  if (!base.tmdbId && found.tmdbId) base.tmdbId = found.tmdbId;
  if (!base.tvdbId && found.tvdbId) base.tvdbId = found.tvdbId;

  const arr = {
    configured: found.configured, inLibrary: found.inLibrary, id: found.item && found.item.id || null,
    monitored: !!(found.item && found.item.monitored), title: found.item && found.item.title || base.title,
    year: found.item && found.item.year || base.year,
    rootFolderPath: found.item && found.item.rootFolderPath || '',
    path: found.item && found.item.path || '',
    qualityProfileId: found.item && found.item.qualityProfileId || null,
    status: found.item && found.item.status || '',
    minimumAvailability: found.item && found.item.minimumAvailability || '',
    seriesType: found.item && found.item.seriesType || '',
    kept: !!(found.item && found.item.kept), keptAt: found.item && found.item.keptAt || null
  };

  let media = null, tv = null;
  if (found.inLibrary && found.item) {
    if (type === 'movie') media = found.item.kept ? movieFileInfoOf(found.item, found.item.movieFile) : await movieFileInfo(found.item.id);
    else tv = await sonarrFileSummary(found.item.id);
  }

  let tmdb = null;
  if (readConfig().tmdb.apiKey) {
    try {
      let id = base.tmdbId;
      if (!id && base.imdbId) {
        const find = await tmdbJson('/find/' + encodeURIComponent(base.imdbId) + '?external_source=imdb_id');
        const list = type === 'movie' ? (find && find.movie_results) : (find && find.tv_results);
        if (list && list.length) id = list[0].id;
      }
      if (id) {
        const d = await tmdbJson('/' + (type === 'movie' ? 'movie/' : 'tv/') + id);
        if (d) {
          base.tmdbId = Number(id);
          tmdb = {
            id: Number(id), status: d.status || '', tagline: d.tagline || '',
            originalLanguage: d.original_language || '',
            runtime: type === 'movie' ? (Number(d.runtime) || null) : ((d.episode_run_time || [])[0] || null),
            genres: (d.genres || []).map(x=>x.name).filter(Boolean),
            networks: (d.networks || []).map(x=>x.name).filter(Boolean),
            voteAverage: Number(d.vote_average) || null,
            poster: d.poster_path ? ('https://image.tmdb.org/t/p/w342' + d.poster_path) : ''
          };
        }
      }
    } catch (_) {}
  }
  const plex = await plexMediaAvailability(Object.assign({}, base, { type }));
  const playback = await resolveUnifiedPlayback(type, svc, found, media, tv, base, arr, tmdb, plex, me);
  return { ok: true, type, service: svc, identity: base, arr, media, tv, tmdb, plex, playback, generatedAt: Date.now() };
}

async function updateArrItem (b, me) {
  const isMovie = String(b.svc || 'radarr') !== 'sonarr';
  const svc = isMovie ? 'radarr' : 'sonarr';
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) return { status: 400, body: { ok: false, message: (isMovie ? 'Radarr' : 'Sonarr') + ' is not configured' } };
  const id = Number(b.id);
  if (!id) return { status: 400, body: { ok: false, message: 'Missing item id' } };

  const got = await arrItem(svc, id);
  if (!got.ok) return { status: 502, body: { ok: false, message: 'Could not read the existing item from ' + svc } };
  const item = got.item;

  const next = Object.assign({}, item);
  if (b.qualityProfileId != null) next.qualityProfileId = Number(b.qualityProfileId) || item.qualityProfileId;
  if (b.monitored != null) next.monitored = !!b.monitored;
  if (isMovie && b.minimumAvailability) next.minimumAvailability = b.minimumAvailability;
  if (!isMovie && b.seriesType) next.seriesType = b.seriesType;

  // Moving to a different root folder: rebuild `path` from the existing folder name.
  if (b.rootFolderPath && b.rootFolderPath !== item.rootFolderPath) {
    const oldPath = String(item.path || '');
    const sep = oldPath.includes('\\') && !oldPath.includes('/') ? '\\' : '/';
    const folderName = oldPath ? oldPath.split(/[\\/]/).filter(Boolean).pop() : (item.folderName || item.title || '');
    const root = String(b.rootFolderPath).replace(/[\\/]+$/, '');
    next.rootFolderPath = b.rootFolderPath;
    next.path = root + sep + folderName;
  }
  if (!next.path) return { status: 400, body: { ok: false, message: 'This item has no path set in ' + svc + ' — fix it there first' } };

  const move = b.moveFiles ? 'true' : 'false';
  const n = isMovie ? 'movie' : 'series';
  const candidates = [got.base + id, '/api/v3/' + n + '/' + id, '/api/v1/' + n + '/' + id, '/api/' + n + '/' + id];
  let last = null;
  for (const c of candidates) {
    const r = await arrPut(svc, c + '?moveFiles=' + move, next);
    if (r.ok) {
      invalidateLive(svc);
      return { status: 200, body: { ok: true, item: r.data || next, message: 'Updated' } };
    }
    last = r;
    if (r.status && r.status !== 404) break;   // a real error — report it rather than trying more routes
    if (!r.status) break;
  }
  logError(svc + ':update', (last && last.message) || 'update failed', 'id=' + id);
  return { status: 502, body: { ok: false, message: (last && last.message) || 'Update failed' } };
}

/* TMDB ids don't exist in Sonarr (it keys on tvdb/imdb), so resolve and cache the mapping
   — otherwise a show added from a TMDB card looks "not added" the next time it renders. */
const EXTMAP_PATH = path.join(DATA_DIR, 'tmdb-map.json');
let extMap = null;
function readExtMap () { if (extMap) return extMap; try { extMap = JSON.parse(fs.readFileSync(EXTMAP_PATH, 'utf8')); } catch (e) { extMap = {}; } return extMap; }
function writeExtMap () { try { fs.writeFileSync(EXTMAP_PATH, JSON.stringify(extMap)); } catch (e) {} }
let _extDirty = false;
function rememberExt (type, tmdbId, imdbId, tvdbId) {
  if (!tmdbId) return;
  const m = readExtMap(), k = type + ':' + tmdbId;
  const prev = m[k] || {};
  const next = { imdbId: imdbId || prev.imdbId || '', tvdbId: tvdbId || prev.tvdbId || null, ts: Date.now() };
  if (prev.imdbId === next.imdbId && String(prev.tvdbId) === String(next.tvdbId)) return;   // no change
  m[k] = next;
  _extDirty = true;   // flushed on a timer so bulk learning isn't one disk write per item
}
setInterval(() => { if (_extDirty) { _extDirty = false; writeExtMap(); } }, 3000).unref?.();
async function resolveExt (type, tmdbId) {
  const m = readExtMap(), k = type + ':' + tmdbId;
  if (m[k]) return m[k];
  const path2 = (type === 'series' ? '/tv/' : '/movie/') + tmdbId + '/external_ids';
  const d = await tmdbJson(path2);
  const rec = { imdbId: (d && d.imdb_id) || '', tvdbId: (d && d.tvdb_id) || null, ts: Date.now() };
  m[k] = rec; writeExtMap();
  return rec;
}
// Answer "is each of these already in the library?" for a batch of TMDB ids.
async function libraryCheck (items) {
  const rIds = await liveLibraryIds('radarr');
  const sIds = await liveLibraryIds('sonarr');
  const rTmdb = new Set(rIds.tmdb || []), rImdb = new Set(rIds.imdb || []);
  const sImdb = new Set(sIds.imdb || []), sTvdb = new Set(sIds.tvdb || []);
  const sTmdb = new Set(sIds.tmdb || []);
  const out = {};
  const need = [];

  // First pass: answer everything we can without touching TMDB.
  for (const it of items.slice(0, 200)) {
    const type = (it.type === 'series' || it.type === 'tv') ? 'series' : 'movie';
    const key = type + ':' + it.tmdbId;
    if (!it.tmdbId) { out[key] = false; continue; }
    const tmdbStr = String(it.tmdbId);
    if (type === 'movie' && rTmdb.has(tmdbStr)) { out[key] = true; continue; }
    if (type === 'series' && sTmdb.has(tmdbStr)) { out[key] = true; continue; }
    const cached = readExtMap()[type + ':' + it.tmdbId];
    if (cached) {
      out[key] = type === 'movie'
        ? !!(cached.imdbId && rImdb.has(cached.imdbId))
        : !!((cached.imdbId && sImdb.has(cached.imdbId)) || (cached.tvdbId && sTvdb.has(String(cached.tvdbId))));
      continue;
    }
    need.push({ type, tmdbId: it.tmdbId, key });
  }

  // Second pass: resolve the unknowns in parallel batches instead of one at a time.
  const BATCH = 8;
  for (let i = 0; i < need.length; i += BATCH) {
    const slice = need.slice(i, i + BATCH);
    const exts = await Promise.all(slice.map(n => resolveExt(n.type, n.tmdbId).catch(() => ({}))));
    slice.forEach((n, idx) => {
      const ext = exts[idx] || {};
      out[n.key] = n.type === 'movie'
        ? !!(ext.imdbId && rImdb.has(ext.imdbId))
        : !!((ext.imdbId && sImdb.has(ext.imdbId)) || (ext.tvdbId && sTvdb.has(String(ext.tvdbId))));
    });
  }
  return out;
}

/* Learn tmdb→imdb/tvdb straight from the *arr libraries: most items already carry both ids,
   so this removes the need for a TMDB lookup for anything you already own. */
function warmExtMapFromLibrary (items, type) {
  let learned = 0;
  for (const x of items || []) {
    if (!x || !x.tmdbId) continue;
    const k = type + ':' + x.tmdbId;
    const m = readExtMap();
    if (m[k] && m[k].imdbId) continue;
    rememberExt(type, x.tmdbId, x.imdbId || '', x.tvdbId || null);
    learned++;
  }
  return learned;
}

/* Live "already added?" index — queried straight from Radarr/Sonarr with a short TTL so
   search results reflect reality, while the disk cache above keeps the browsers fast. */
const LIVE_IDS_TTL = 60000;
const SONARR_LIVE_IDS_TTL = 15000;
let liveIdx = { radarr: { ts: 0, ids: null }, sonarr: { ts: 0, ids: null }, lidarr: { ts: 0, ids: null } };
// Library changed (add, edit, webhook, wizard): drop every cached view of that service.
function invalidateLive (svc) {
  liveIdx[svc] = { ts: 0, ids: null };
  memoClear('arrlist:' + svc + ':');
  if (svc === 'sonarr') memoClear('missing:');
}
async function liveLibraryIds (svc, force) {
  const cur = liveIdx[svc];
  const cfg = readConfig()[svc];
  const empty = { imdb: [], tmdb: [], tvdb: [], file: [], ts: Date.now(), configured: false, live: false };
  if (!cfg.url || !cfg.apiKey) return empty;
  const ttl = svc === 'sonarr' ? SONARR_LIVE_IDS_TTL : LIVE_IDS_TTL;
  if (!force && cur.ids && (Date.now() - cur.ts) < ttl) {
    return Object.assign({}, cur.ids, { ageSeconds: Math.round((Date.now() - cur.ts) / 1000), live: false });
  }
  const r = await arrListAll(svc, svc === 'radarr' ? '/api/v3/movie' : '/api/v3/series');
  if (!r.ok) {
    if (cur.ids) return Object.assign({}, cur.ids, { stale: true, live: false });
    return Object.assign({}, empty, { configured: true, error: 'could not read ' + svc });
  }
  const ids = { imdb: [], tmdb: [], tvdb: [], file: [], configured: true };
  for (const x of r.items) {
    if (x.imdbId) ids.imdb.push(x.imdbId);
    if (x.tmdbId) ids.tmdb.push(String(x.tmdbId));
    if (x.tvdbId) ids.tvdb.push(String(x.tvdbId));
    // remember the id mapping so "is this added?" rarely needs a TMDB round-trip
    if (x.tmdbId && (x.imdbId || x.tvdbId)) rememberExt(svc === 'radarr' ? 'movie' : 'series', x.tmdbId, x.imdbId || '', x.tvdbId || null);
    const done = svc === 'radarr' ? !!x.hasFile : !!(x.statistics && x.statistics.episodeCount && x.statistics.episodeFileCount >= x.statistics.episodeCount);
    if (done && x.imdbId) ids.file.push(x.imdbId);
  }
  ids.count = r.items.length;
  if (svc === 'radarr') {
    keptMovies.sync(r.items);
    const k = keptIds();   // kept by MEDIARR after a cleanup: still in the library
    for (const v of k.tmdb) ids.tmdb.push(v);
    for (const v of k.imdb) ids.imdb.push(v);
    for (const v of k.file) ids.file.push(v);
  }
  liveIdx[svc] = { ts: Date.now(), ids };
  return Object.assign({}, ids, { ts: Date.now(), ageSeconds: 0, live: true });
}

/* ---------- Docker container controls ----------
   The Docker socket is effectively host-root access. Keep this feature opt-in,
   admin-only, and constrained to an explicit container/service allow-list.
   Requests never accept a Docker API path or arbitrary command from the browser. */
function normalizeDockerAllowed (raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[\n,;]+/);
  const seen = new Set(), out = [];
  for (const x of list) {
    const name = String(x || '').trim().replace(/^\/+/, '');
    if (!name || name.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(name);
    if (out.length >= 50) break;
  }
  return out;
}
function dockerRawRequest (method, apiPath, timeoutMs, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    let payload = null;
    if (body != null) payload = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = Object.assign({ Host: 'localhost', Accept: 'application/json' }, extraHeaders || {});
    headers['Content-Length'] = payload ? payload.length : 0;
    if (payload && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const req = http.request({ socketPath: DOCKER_SOCKET, path: apiPath, method, headers }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { if (text.length < 2 * 1024 * 1024) text += chunk; });
      res.on('end', () => {
        let data = null;
        if (text.trim()) { try { data = JSON.parse(text); } catch (_) { data = text; } }
        resolve({ status: res.statusCode || 0, data, body: text, headers: res.headers });
      });
    });
    req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error('Docker API timed out')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
let _dockerApiVersion = null;
async function dockerApiVersion () {
  if (_dockerApiVersion) return _dockerApiVersion;
  const r = await dockerRawRequest('GET', '/version', 5000);
  if (r.status < 200 || r.status >= 300 || !r.data || !r.data.ApiVersion) {
    const m = r.data && r.data.message ? r.data.message : ('HTTP ' + r.status);
    throw new Error('Docker API unavailable: ' + m);
  }
  _dockerApiVersion = String(r.data.ApiVersion);
  return _dockerApiVersion;
}
async function dockerApi (method, apiPath, timeoutMs, body, extraHeaders) {
  const version = await dockerApiVersion();
  const r = await dockerRawRequest(method, '/v' + version + apiPath, timeoutMs, body, extraHeaders);
  if (r.status >= 200 && r.status < 300) return r;
  // Docker returns 304 for a start/stop that would not change state; treat it as harmless.
  if (r.status === 304) return r;
  const msg = r.data && r.data.message ? r.data.message : (r.body || ('HTTP ' + r.status));
  const e = new Error(msg); e.statusCode = r.status; throw e;
}
function dockerAliases (c) {
  const out = [];
  for (const n of (c.Names || [])) { const x = String(n || '').replace(/^\/+/, ''); if (x) out.push(x); }
  const svc = c.Labels && c.Labels['com.docker.compose.service'];
  if (svc) out.push(String(svc));
  return [...new Set(out)];
}
function dockerIsSelf (c) {
  if (!c || !c.Id) return false;
  const id = String(c.Id).toLowerCase();
  if (_selfInspect && _selfInspect.Id) return id === String(_selfInspect.Id).toLowerCase();
  const ids = detectRuntime().ids;
  if (ids.length) return ids.includes(id);
  const host = String(os.hostname() || '').toLowerCase();
  return !!(host && id.startsWith(host));
}
function dockerImageCanUpdate (image) {
  const x = String(image || '').trim();
  return !!x && !/^sha256:/i.test(x) && !/@sha256:/i.test(x);
}
function dockerImagePullSpec (image) {
  const x = String(image || '').trim();
  if (!dockerImageCanUpdate(x)) throw new Error('This container uses an immutable image digest/ID and cannot be updated from this panel');
  const slash = x.lastIndexOf('/'), colon = x.lastIndexOf(':');
  const tagged = colon > slash;
  const fromImage = tagged ? x.slice(0, colon) : x;
  const tag = tagged ? x.slice(colon + 1) : 'latest';
  if (!fromImage || !tag) throw new Error('Could not determine the container image tag');
  return { fromImage, tag, ref: fromImage + ':' + tag };
}
// Container recreation and replace-with-rollback are shared with update-helper.js.
const dockerRecreate = require('./docker-recreate');
let _dockerShared = null;
function dockerShared () {
  if (!_dockerShared) _dockerShared = dockerRecreate.makeDocker(async (method, apiPath, body, timeoutMs) => {
    const version = await dockerApiVersion();
    return dockerRawRequest(method, '/v' + version + apiPath, timeoutMs || 30000, body);
  });
  return _dockerShared;
}
async function dockerInspectContainer (id) {
  return (await dockerApi('GET', '/containers/' + encodeURIComponent(id) + '/json', 10000)).data || {};
}
async function dockerInspectImage (ref) {
  return (await dockerApi('GET', '/images/' + encodeURIComponent(ref) + '/json', 10000)).data || {};
}
async function dockerPullConfiguredImage (image) {
  const spec = dockerImagePullSpec(image), version = await dockerApiVersion();
  const r = await dockerRawRequest('POST',
    '/v' + version + '/images/create?fromImage=' + encodeURIComponent(spec.fromImage) + '&tag=' + encodeURIComponent(spec.tag),
    15 * 60 * 1000);
  if (r.status < 200 || r.status >= 300) throw new Error((r.data && r.data.message) || ('Docker image pull failed (HTTP ' + r.status + ')'));
  const errLine = String(r.body || '').split(/\r?\n/).filter(Boolean).map(x => { try { return JSON.parse(x); } catch (_) { return null; } }).find(x => x && (x.error || x.errorDetail));
  if (errLine) throw new Error(errLine.error || (errLine.errorDetail && errLine.errorDetail.message) || 'Docker image pull failed');
  const img = await dockerInspectImage(spec.ref);
  if (!img.Id) throw new Error('Docker pulled the image but did not return an image ID');
  return { ref: spec.ref, id: String(img.Id) };
}
const _dockerUpdating = new Set();
async function dockerUpdateAllowedContainer (target) {
  const lock = String(target && (target.fullId || target.name) || '');
  if (!lock) throw new Error('Container could not be identified');
  if (_dockerUpdating.has(lock)) throw new Error('An update is already running for this container');
  _dockerUpdating.add(lock);
  try {
    const old = await dockerInspectContainer(target.fullId);
    const name = String(old.Name || target.name || '').replace(/^\/+/, '');
    const imageRef = String(old.Config && old.Config.Image || target.image || '').trim();
    const oldImageId = String(old.Image || '').trim();
    const wasRunning = !!(old.State && old.State.Running);
    if (!name || !imageRef || !oldImageId) throw new Error('Could not capture the current container configuration for rollback');
    const pulled = await dockerPullConfiguredImage(imageRef);
    if (pulled.id === oldImageId) return { updated: false, message: 'Image is already current', image: pulled.ref, imageId: pulled.id, containerId: target.fullId };
    // The original is renamed and stopped (not deleted) until the replacement is proven
    // healthy with every mount intact; on any failure it is restored untouched.
    const r = await dockerShared().replaceContainer({
      id: target.fullId, image: pulled.ref, readySeconds: 90, envFromImage: true,
      log: m => console.log('[docker-update] ' + name + ': ' + m)
    });
    if (r.ok) {
      return { updated: true, message: 'Container updated successfully' + (r.warning ? ' — ' + r.warning : ''),
               image: pulled.ref, previousImageId: oldImageId, imageId: pulled.id, containerId: r.id, wasRunning };
    }
    if (r.rolledBack) throw new Error('Update failed; previous container was restored: ' + r.reason);
    throw new Error('Update failed and rollback also failed: ' + r.reason + (r.recovery ? ' · recover with: ' + r.recovery : ''));
  } finally {
    _dockerUpdating.delete(lock);
  }
}
async function dockerAllowedContainers () {
  const cfg = readConfig().dockerControl || DEFAULT_CONFIG.dockerControl;
  const allowed = normalizeDockerAllowed(cfg.allowedContainers);
  const wanted = new Set(allowed.map(x => x.toLowerCase()));
  await dockerSelfInspect().catch(() => null);   // so MEDIARR's own container is recognised below
  const r = await dockerApi('GET', '/containers/json?all=1', 8000);
  const all = Array.isArray(r.data) ? r.data : [];
  return all.filter(c => dockerAliases(c).some(a => wanted.has(String(a).toLowerCase()))).map(c => {
    const aliases = dockerAliases(c);
    return {
      id: String(c.Id || '').slice(0, 12),
      fullId: String(c.Id || ''),
      name: aliases[0] || String(c.Id || '').slice(0, 12),
      service: (c.Labels && c.Labels['com.docker.compose.service']) || '',
      image: c.Image || '', state: c.State || '', status: c.Status || '',
      allowedAs: aliases.find(a => wanted.has(String(a).toLowerCase())) || '',
      self: dockerIsSelf(c),
      updatable: !dockerIsSelf(c) && dockerImageCanUpdate(c.Image || '')
    };
  }).sort((a,b) => a.name.localeCompare(b.name));
}
async function dockerControlStatus () {
  const cfg = readConfig().dockerControl || DEFAULT_CONFIG.dockerControl;
  const allowedContainers = normalizeDockerAllowed(cfg.allowedContainers);
  const base = { enabled: !!cfg.enabled, socketPath: DOCKER_SOCKET,
    socketPresent: fs.existsSync(DOCKER_SOCKET), allowedContainers, containers: [] };
  if (!base.enabled) { base.message = 'Docker controls are disabled'; return base; }
  if (!base.socketPresent) { base.message = 'Docker socket is not mounted at ' + DOCKER_SOCKET; return base; }
  try {
    const version = await dockerApiVersion();
    base.apiVersion = version;
    base.containers = await dockerAllowedContainers();
    base.available = true;
    if (!base.containers.length) base.message = 'Docker connected, but no allowed containers were found';
  } catch (e) {
    base.available = false; base.message = e.message;
  }
  return base;
}


/* ---------- MEDIARR 2.0 intelligence / requests / notification inbox ----------
   This layer intentionally composes the existing Radarr, Sonarr, Plex, SAB and
   watch-progress systems instead of introducing another database dependency. */
// Automation settings are a small document in mediarr.db; the Notification Center
// inbox (last 2,000 events) and per-user read state are database tables.
const V2_AUTOMATION_DEFAULTS = { mode:'report', enabled:false, intervalMinutes:60, plexScanAfterImport:true, searchMissingMovies:true, searchMissingEpisodes:true, minFreeGB:50, lastRun:0, lastResult:null };
let _v2State = null;
function v2State () {
  if (_v2State) return _v2State;
  let a = null; try { a = store.kv.get('v2.automation', null); } catch (_) {}
  return (_v2State = { automation: Object.assign({}, V2_AUTOMATION_DEFAULTS, a || {}) });
}
function v2Save () {
  try { store.kv.set('v2.automation', v2State().automation); } catch (e) { logError('v2-automation', e.message, 'save'); }
}
function v2InboxPush (ev) {
  try {
    const key=String(ev.event||'event')+'|'+String(ev.title||'')+'|'+String(ev.message||'');
    const top=store.inbox.top();
    if (top && top.key===key && Date.now()-Number(top.ts||0)<60000) return;
    store.inbox.push({ id:crypto.randomBytes(8).toString('hex'), key, ts:Number(ev.ts)||Date.now(), event:String(ev.event||'event'), title:String(ev.title||'MEDIARR').slice(0,220), message:String(ev.message||'').slice(0,800), level:String(ev.level||'info') });
  } catch (_) {}
}
function v2InboxFor (username) {
  try { return store.inbox.listFor(username, 500); } catch (_) { return []; }
}
function v2MarkInbox (username, ids, all) {
  try { store.inbox.markRead(username, ids, all); } catch (e) { logError('v2-inbox', e.message, 'mark read'); }
}
/* ---------- music (Lidarr) ----------
   Search uses Lidarr's own lookup (MusicBrainz), since TMDB/Cinemeta don't cover music.
   Adding runs server-side so the configured profiles, daily request limits, request
   history and notifications apply exactly as they do for movies and TV. */
const LIDARR_MONITOR = ['all', 'future', 'missing', 'existing', 'latest', 'first', 'none'];
const _musicLookup = new Map();   // 'artist:<mbid>' | 'album:<mbid>' -> { at, obj }
function rememberLookup (kind, id, obj) {
  if (!id || !obj) return;
  _musicLookup.set(kind + ':' + id, { at: Date.now(), obj });
  if (_musicLookup.size > 2000) { const cut = Date.now() - 3600000; for (const [k, v] of _musicLookup) if (v.at < cut) _musicLookup.delete(k); }
}
function recallLookup (kind, id) { const v = _musicLookup.get(kind + ':' + id); return v && Date.now() - v.at < 3600000 ? v.obj : null; }
function lidarrImage (images, types) {
  for (const t of types) { const i = (images || []).find(x => x && x.coverType === t); if (i && i.remoteUrl) return i.remoteUrl; }
  return '';
}
const lidarrArrayOrFail = x => Array.isArray(x) ? x : Object.assign([], { ok: false });
function lidarrLibArtists () { return memo('arrlist:lidarr:artist', V2_LIST_TTL_MS, () => arrJson('lidarr', '/api/v1/artist').then(lidarrArrayOrFail)); }
function lidarrLibAlbums () { return memo('arrlist:lidarr:album', V2_LIST_TTL_MS, () => arrJson('lidarr', '/api/v1/album').then(lidarrArrayOrFail)); }
async function lidarrLookupOne (kind, id) {
  const hit = recallLookup(kind, id); if (hit) return hit;
  const key = kind === 'artist' ? 'foreignArtistId' : 'foreignAlbumId';
  const list = await arrJson('lidarr', '/api/v1/' + kind + '/lookup?term=' + encodeURIComponent('lidarr:' + id));
  const o = Array.isArray(list) ? list.find(x => String(x[key]) === String(id)) || null : null;
  if (o) rememberLookup(kind, id, o);
  return o;
}
async function lidarrDefaults () {
  const cfg = readConfig().lidarr;
  let q = cfg.qualityProfileId, m = cfg.metadataProfileId, root = cfg.rootFolderPath;
  if (!q || !m || !root) {
    // fall back to the root folder's own defaults, then the first profiles
    const folders = (await arrJson('lidarr', '/api/v1/rootfolder')) || [];
    const f = folders.find(x => x.path === root) || folders[0] || {};
    root = root || f.path || '';
    if (!q) q = f.defaultQualityProfileId || (((await arrJson('lidarr', '/api/v1/qualityprofile')) || [])[0] || {}).id || '';
    if (!m) m = f.defaultMetadataProfileId || (((await arrJson('lidarr', '/api/v1/metadataprofile')) || [])[0] || {}).id || '';
  }
  return { qualityProfileId: Number(q) || q, metadataProfileId: Number(m) || m, rootFolderPath: root, monitor: LIDARR_MONITOR.includes(cfg.monitor) ? cfg.monitor : 'all' };
}
async function musicSearch (q) {
  if (!arrConfigured('lidarr')) return { configured: false, items: [] };
  q = String(q || '').trim();
  if (q.length < 2) return { configured: true, items: [] };
  const t = encodeURIComponent(q);
  const [artists, albums, libA, libB] = await Promise.all([
    arrJson('lidarr', '/api/v1/artist/lookup?term=' + t), arrJson('lidarr', '/api/v1/album/lookup?term=' + t),
    lidarrLibArtists().catch(() => []), lidarrLibAlbums().catch(() => [])
  ]);
  if (!Array.isArray(artists) && !Array.isArray(albums)) return { configured: true, error: 'Lidarr couldn’t be reached or returned an error.', items: [] };
  const haveArtist = new Map((libA || []).map(a => [String(a.foreignArtistId || ''), a]));
  const haveAlbum = new Map((libB || []).map(a => [String(a.foreignAlbumId || ''), a]));
  const items = [];
  for (const a of (artists || []).slice(0, 12)) {
    const id = String(a.foreignArtistId || ''); if (!id) continue;
    rememberLookup('artist', id, a);
    const lib = haveArtist.get(id);
    items.push({ kind: 'artist', foreignArtistId: id, title: a.artistName || '', disambiguation: a.disambiguation || '', artistType: a.artistType || '',
      overview: String(a.overview || '').slice(0, 400), genres: (a.genres || []).slice(0, 3), poster: a.remotePoster || lidarrImage(a.images, ['poster', 'fanart']),
      inLibrary: !!lib, libraryId: lib ? lib.id : null });
  }
  for (const al of (albums || []).slice(0, 24)) {
    const id = String(al.foreignAlbumId || ''); if (!id) continue;
    rememberLookup('album', id, al);
    const art = al.artist || {}, lib = haveAlbum.get(id), libArt = haveArtist.get(String(art.foreignArtistId || ''));
    const hasFiles = !!(lib && lib.statistics && lib.statistics.trackFileCount > 0);
    items.push({ kind: 'album', foreignAlbumId: id, foreignArtistId: String(art.foreignArtistId || ''), title: al.title || '', artistName: art.artistName || '',
      year: String(al.releaseDate || '').slice(0, 4), albumType: al.albumType || '', poster: al.remoteCover || lidarrImage(al.images, ['cover', 'disc']),
      inLibrary: !!(lib && (lib.monitored || hasFiles)), hasFiles, libraryId: lib ? lib.id : null,
      artistInLibrary: !!libArt, artistLibraryId: libArt ? libArt.id : null });
  }
  return { configured: true, items };
}
async function musicAdd (b, me, req) {
  if (!arrConfigured('lidarr')) return { status: 400, body: { ok: false, message: 'Lidarr is not configured' } };
  const kind = b.kind === 'album' ? 'album' : 'artist';
  if (!addAllowed(me, 'lidarr')) return { status: 403, body: { ok: false, message: addDeniedMessage('lidarr') } };
  if (me.role !== 'admin' && me.dailyLimit > 0 && addsTodayCount(me.username) >= me.dailyLimit)
    return { status: 429, body: { ok: false, message: 'Daily add limit reached (' + me.dailyLimit + ')' } };
  const d = await lidarrDefaults();
  if (!d.qualityProfileId || !d.metadataProfileId || !d.rootFolderPath)
    return { status: 400, body: { ok: false, message: 'Choose a quality profile, metadata profile and root folder for Lidarr in Settings first.' } };
  const search = b.search !== false;
  const monitor = LIDARR_MONITOR.includes(b.monitor) ? b.monitor : d.monitor;
  const [libA, libB] = await Promise.all([lidarrLibArtists().catch(() => []), lidarrLibAlbums().catch(() => [])]);
  const profileFields = { qualityProfileId: d.qualityProfileId, metadataProfileId: d.metadataProfileId, rootFolderPath: d.rootFolderPath };
  let result, title = '', year = '';
  if (kind === 'artist') {
    const id = String(b.foreignArtistId || '');
    if (!id) return { status: 400, body: { ok: false, message: 'Missing artist' } };
    const have = (libA || []).find(a => String(a.foreignArtistId) === id);
    if (have) return { status: 200, body: { ok: true, alreadyInLibrary: true, id: have.id, message: 'Already in Lidarr' } };
    const a = await lidarrLookupOne('artist', id);
    if (!a) return { status: 404, body: { ok: false, message: 'Lidarr couldn’t find that artist' } };
    title = a.artistName || '';
    const payload = Object.assign({}, a, profileFields, { monitored: true, monitorNewItems: monitor === 'none' ? 'none' : 'all',
      addOptions: { monitor, searchForMissingAlbums: search } });
    delete payload.id;
    result = await arrPost('lidarr', '/api/v1/artist', payload);
  } else {
    const id = String(b.foreignAlbumId || '');
    if (!id) return { status: 400, body: { ok: false, message: 'Missing album' } };
    const inDb = (libB || []).find(x => String(x.foreignAlbumId) === id);
    if (inDb) {
      // The artist is already in Lidarr: monitor this album (and search for it)
      title = ((inDb.artist && inDb.artist.artistName) || '') + ' — ' + (inDb.title || ''); year = String(inDb.releaseDate || '').slice(0, 4);
      if (inDb.monitored) return { status: 200, body: { ok: true, alreadyInLibrary: true, id: inDb.id, message: 'Already in Lidarr' } };
      const r = await arrPut('lidarr', '/api/v1/album/monitor', { albumIds: [inDb.id], monitored: true });
      if (!r.ok) return { status: r.status || 502, body: { ok: false, message: 'Lidarr: ' + (r.message || 'could not monitor the album') } };
      if (search) await arrCommand('lidarr', { name: 'AlbumSearch', albumIds: [inDb.id] });
      result = { ok: true, data: inDb };
    } else {
      const al = await lidarrLookupOne('album', id);
      if (!al) return { status: 404, body: { ok: false, message: 'Lidarr couldn’t find that album' } };
      const art = Object.assign({}, al.artist || {});
      const libArt = (libA || []).find(a => String(a.foreignArtistId) === String(art.foreignArtistId));
      // A new artist is added unmonitored so only this album is wanted
      const artistPayload = libArt ? libArt : Object.assign(art, profileFields, { monitored: true, monitorNewItems: 'none', addOptions: { monitor: 'none', searchForMissingAlbums: false } });
      if (!libArt) delete artistPayload.id;
      const payload = Object.assign({}, al, { monitored: true, artist: artistPayload, addOptions: { searchForNewAlbum: search } });
      delete payload.id;
      title = (art.artistName || '') + ' — ' + (al.title || ''); year = String(al.releaseDate || '').slice(0, 4);
      result = await arrPost('lidarr', '/api/v1/album', payload);
    }
  }
  if (!result.ok) {
    if (/already/i.test(result.message || '')) return { status: 200, body: { ok: true, alreadyInLibrary: true, message: 'Already in Lidarr' } };
    return { status: result.status || 502, body: { ok: false, message: 'Lidarr: ' + (result.message || 'add failed') } };
  }
  logAdd({ ts: Date.now(), username: me.username, role: me.role, service: 'lidarr', type: kind, title, year, ip: clientIp(req) });
  notify('added', '🎵 ' + title + (year ? ' (' + year + ')' : ''), 'Added to Lidarr by ' + me.username, 'good',
    { svc: 'lidarr', item: kind === 'artist' ? Object.assign({}, result.data || {}) : Object.assign({}, (result.data && result.data.artist) || {}), album: kind === 'artist' ? null : Object.assign({}, result.data || {}) });
  invalidateLive('lidarr');
  if (kind === 'artist' && result.data && result.data.id) upsertLibCacheItem('lidarr', result.data);
  scheduleLibraryReconcile('lidarr', 1500);
  try { realtimePush('arr.added', { service: 'lidarr', title, year, user: me.username, id: (result.data && result.data.id) || null }); } catch (_) {}
  return { status: 200, body: { ok: true, title, id: (result.data && result.data.id) || null } };
}
function slimArtistDetail (a) {
  const st = a.statistics || {};
  return { id: a.id || null, foreignArtistId: a.foreignArtistId || '', name: a.artistName || '', disambiguation: a.disambiguation || '',
    overview: String(a.overview || '').slice(0, 1500), genres: (a.genres || []).slice(0, 6), type: a.artistType || '', status: a.status || '',
    poster: a.remotePoster || lidarrImage(a.images, ['poster']), fanart: lidarrImage(a.images, ['fanart', 'banner']), monitored: !!a.monitored,
    statistics: { albumCount: st.albumCount || 0, trackFileCount: st.trackFileCount || 0, totalTrackCount: st.totalTrackCount || 0, percentOfTracks: st.percentOfTracks || 0, sizeOnDisk: st.sizeOnDisk || 0 },
    links: (a.links || []).filter(l => l && /^https?:/i.test(l.url || '')).slice(0, 5).map(l => ({ name: l.name || '', url: l.url })) };
}
function slimAlbumDetail (al) {
  const st = al.statistics || {};
  return { id: al.id, foreignAlbumId: al.foreignAlbumId || '', title: al.title || '', albumType: al.albumType || '', secondaryTypes: al.secondaryTypes || [],
    releaseDate: al.releaseDate || '', monitored: !!al.monitored, cover: al.remoteCover || lidarrImage(al.images, ['cover']),
    statistics: { trackFileCount: st.trackFileCount || 0, totalTrackCount: st.totalTrackCount || 0, trackCount: st.trackCount || 0, percentOfTracks: st.percentOfTracks || 0, sizeOnDisk: st.sizeOnDisk || 0 } };
}
async function musicArtist (q) {
  if (!arrConfigured('lidarr')) return { configured: false };
  let artist = null;
  if (q.id) artist = await arrJson('lidarr', '/api/v1/artist/' + Number(q.id));
  else if (q.foreignArtistId) artist = ((await lidarrLibArtists().catch(() => [])) || []).find(a => String(a.foreignArtistId) === String(q.foreignArtistId)) || null;
  if (!artist || !artist.id) {
    const look = q.foreignArtistId ? await lidarrLookupOne('artist', String(q.foreignArtistId)) : null;
    if (!look) return { configured: true, found: false };
    return { configured: true, found: true, inLibrary: false, artist: slimArtistDetail(look), albums: [] };
  }
  const albums = (await arrJson('lidarr', '/api/v1/album?artistId=' + Number(artist.id))) || [];
  return { configured: true, found: true, inLibrary: true, artist: slimArtistDetail(artist),
    albums: albums.map(slimAlbumDetail).sort((a, b) => String(b.releaseDate).localeCompare(String(a.releaseDate))) };
}

/* ---------- Spotify (per-user link) ----------
   Each person links their own Spotify account through the admin's Spotify app (OAuth
   authorization-code flow). MEDIARR reads their top artists, followed artists and saved
   albums, marks what Lidarr already has, and requests the rest through musicAdd, so request
   limits, "Can add: Music" and history apply as usual. Tokens stay in users.json on the
   server; the browser never sees them. */
const SPOTIFY_ACCOUNTS = String(process.env.SPOTIFY_ACCOUNTS_URL || 'https://accounts.spotify.com').replace(/\/+$/, '');
const SPOTIFY_API = String(process.env.SPOTIFY_API_URL || 'https://api.spotify.com/v1').replace(/\/+$/, '');
const SPOTIFY_SCOPES = 'user-top-read user-follow-read user-library-read';
const SPOTIFY_STATE_MS = 15 * 60 * 1000;
const _spotifyStates = new Map();   // state -> { username, redirect, at }
const _spotifyRefresh = new Map();  // username -> pending refresh promise
function spotifyCfg () { return readConfig().spotify || {}; }
function spotifyConfigured () { const c = spotifyCfg(); return !!(c.clientId && c.clientSecret); }
function spotifySuggestedRedirect (req) {
  const base = requestBaseUrl(req);
  return (/^https:\/\//.test(base) ? base : 'http://127.0.0.1:' + PORT) + '/api/spotify/callback';
}
function spotifyRedirect (req) { return spotifyCfg().redirectUri || spotifySuggestedRedirect(req); }
function spotifyError (msg, status, code) { const e = new Error(msg); e.status = status || 502; e.code = code || ''; return e; }
async function spotifyTokenRequest (params, creds) {
  const c = creds || spotifyCfg();
  if (!c.clientId || !c.clientSecret) throw spotifyError('Spotify is not set up in Settings', 400);
  const body = new URLSearchParams(params).toString();
  const r = await upstream(SPOTIFY_ACCOUNTS + '/api/token', { method: 'POST', timeout: 15000, body, headers: {
    'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body),
    'Authorization': 'Basic ' + Buffer.from(c.clientId + ':' + c.clientSecret).toString('base64') } });
  let j = {}; try { j = JSON.parse(r.body.toString('utf8') || '{}'); } catch (_) {}
  if (r.status >= 400 || !j.access_token) {
    const code = j.error || '';
    const msg = code === 'invalid_client' ? 'Spotify rejected the Client ID or Client secret in Settings'
      : (j.error_description || code || ('Spotify returned HTTP ' + r.status));
    throw spotifyError(msg, r.status >= 500 ? 502 : 400, code);
  }
  return j;
}
async function testSpotify (clientId, secret) {
  const cur = spotifyCfg();
  const c = { clientId: String(clientId || cur.clientId || '').trim(), clientSecret: String(secret || cur.clientSecret || '').trim() };
  if (!c.clientId) throw new Error('Enter the Spotify Client ID');
  if (!c.clientSecret) throw new Error('Enter the Spotify Client secret');
  await spotifyTokenRequest({ grant_type: 'client_credentials' }, c);
  return { name: 'Spotify', ok: true };
}
function setUserSpotify (username, sp) {
  const data = readUsers();
  const u = data.users.find(x => x.username.toLowerCase() === String(username).toLowerCase());
  if (!u) return false;
  if (sp) u.spotify = sp; else delete u.spotify;
  writeUsers(data);
  memoClear('spotify:lib:' + u.username.toLowerCase());
  return true;
}
function spotifyPublicStatus (me) {
  const u = findUser(me.username) || me, sp = u.spotify;
  return { configured: spotifyConfigured(), linked: !!(sp && sp.refreshToken), name: sp ? (sp.name || sp.id || '') : '', linkedAt: sp ? sp.linkedAt || null : null,
    lidarr: arrConfigured('lidarr'), canRequest: arrConfigured('lidarr') && addAllowed(me, 'lidarr') };
}
async function spotifyAccessToken (username, force) {
  const u = findUser(username), sp = u && u.spotify;
  if (!sp || !sp.refreshToken) throw spotifyError('Spotify isn’t linked to your account', 409, 'not_linked');
  if (!force && sp.accessToken && sp.expiresAt - 60000 > Date.now()) return sp.accessToken;
  const key = u.username.toLowerCase();
  if (_spotifyRefresh.has(key)) return _spotifyRefresh.get(key);
  const job = (async () => {
    try {
      const j = await spotifyTokenRequest({ grant_type: 'refresh_token', refresh_token: sp.refreshToken });
      const cur = (findUser(username) || {}).spotify || sp;
      setUserSpotify(username, Object.assign({}, cur, { accessToken: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000,
        refreshToken: j.refresh_token || cur.refreshToken }));
      return j.access_token;
    } catch (e) {
      if (e.code === 'invalid_grant') {
        setUserSpotify(username, null);
        throw spotifyError('Your Spotify link has expired or was removed in Spotify. Link Spotify again.', 409, 'not_linked');
      }
      throw e;
    } finally { _spotifyRefresh.delete(key); }
  })();
  _spotifyRefresh.set(key, job);
  return job;
}
async function spotifyGet (username, pathAndQuery, token) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const tok = token || await spotifyAccessToken(username, attempt > 0);
    const r = await upstream(SPOTIFY_API + pathAndQuery, { headers: { 'Authorization': 'Bearer ' + tok, 'Accept': 'application/json' }, timeout: 15000 });
    const text = r.body.toString('utf8');
    let j = null; try { j = JSON.parse(text || 'null'); } catch (_) {}
    if (r.status === 401 && !token && attempt === 0) continue;   // stale token: refresh once
    if (r.status === 403) {
      const m = String((j && j.error && j.error.message) || text || '');
      throw spotifyError(/not registered|developer dashboard/i.test(m)
        ? 'This Spotify account isn’t allowed to use your MEDIARR Spotify app yet. Ask your MEDIARR admin to add your Spotify email under User Management in the Spotify developer dashboard.'
        : 'Spotify refused the request (' + (m || 'HTTP 403') + ')', 403, 'forbidden');
    }
    if (r.status === 429) throw spotifyError('Spotify is busy. Try again in ' + (Number(r.headers['retry-after']) || 30) + ' seconds.', 429);
    if (r.status >= 400) throw spotifyError('Spotify returned HTTP ' + r.status + ((j && j.error && j.error.message) ? ': ' + j.error.message : ''), 502);
    return j;
  }
  throw spotifyError('Spotify sign-in expired', 401);
}
async function spotifyFinishLink (state, code, error, expectUser) {
  const entry = _spotifyStates.get(String(state || ''));
  if (!entry || Date.now() - entry.at > SPOTIFY_STATE_MS) throw spotifyError('This Spotify sign-in has expired or was already used. Start again from MEDIARR.', 400);
  if (expectUser && entry.username.toLowerCase() !== String(expectUser).toLowerCase()) throw spotifyError('That Spotify sign-in was started by a different MEDIARR user.', 403);
  _spotifyStates.delete(String(state));
  if (error) throw spotifyError(error === 'access_denied' ? 'Spotify sign-in was cancelled.' : 'Spotify said: ' + error, 400);
  if (!code) throw spotifyError('Spotify didn’t send a sign-in code.', 400);
  const tok = await spotifyTokenRequest({ grant_type: 'authorization_code', code: String(code), redirect_uri: entry.redirect });
  if (!tok.refresh_token) throw spotifyError('Spotify didn’t return a refresh token.', 502);
  const prof = await spotifyGet(entry.username, '/me', tok.access_token);
  setUserSpotify(entry.username, { id: String((prof && prof.id) || ''), name: String((prof && (prof.display_name || prof.id)) || ''),
    accessToken: tok.access_token, refreshToken: tok.refresh_token, expiresAt: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
    scope: tok.scope || SPOTIFY_SCOPES, linkedAt: Date.now() });
  return { username: entry.username, name: (prof && (prof.display_name || prof.id)) || '' };
}
function spotifyPage (ok, title, msg) {
  const back = '/?spotify=' + (ok ? 'linked' : 'error');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    (ok ? '<meta http-equiv="refresh" content="2;url=' + back + '">' : '') + '<title>' + htmlEsc(title) + ' · MEDIARR</title>' +
    '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0b10;color:#efe9f5;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}' +
    'main{max-width:440px;padding:32px 24px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#b8aec4;margin:0 0 20px}' +
    'a{display:inline-block;padding:12px 20px;border-radius:10px;background:' + (ok ? '#1ed760' : '#e8b04b') + ';color:#0d0b10;font-weight:700;text-decoration:none}</style></head>' +
    '<body><main><h1>' + (ok ? '✓ ' : '') + htmlEsc(title) + '</h1><p>' + htmlEsc(msg) + '</p><a href="' + back + '">Back to MEDIARR</a></main></body></html>';
}
function htmlEsc (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
async function spotifyCallback (req, u, res) {
  const q = u.searchParams, who = currentUser(req);   // signed in here as someone else? refuse
  let page;
  try {
    const r = await spotifyFinishLink(q.get('state'), q.get('code'), q.get('error'), who ? who.username : null);
    page = spotifyPage(true, 'Spotify linked', 'Spotify' + (r.name ? ' (' + r.name + ')' : '') + ' is now linked to the MEDIARR account “' + r.username + '”.');
  } catch (e) {
    logError('spotify:link', e.message);
    page = spotifyPage(false, 'Couldn’t link Spotify', e.message);
  }
  return sendBody(res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, page);
}
function spotifyImg (images) { const im = (images || []).slice().sort((a, b) => (a.width || 0) - (b.width || 0)); return ((im.find(i => (i.width || 0) >= 160) || im[im.length - 1]) || {}).url || ''; }
async function spotifyPages (username, first, max) {
  const out = []; let url = first, n = 0;
  while (url && n++ < max) {
    const j = await spotifyGet(username, url);
    const box = j && j.artists ? j.artists : j;   // /me/following wraps its page in "artists"
    out.push(...((box && box.items) || []));
    const next = box && box.next;
    url = next ? next.replace(SPOTIFY_API, '').replace(/^https?:\/\/[^/]+\/v1/, '') : null;
  }
  return out;
}
function spotifyLibraryRaw (username) {
  return memo('spotify:lib:' + username.toLowerCase(), 10 * 60 * 1000, async () => {
    const [top, followed, saved] = await Promise.all([
      spotifyGet(username, '/me/top/artists?limit=50&time_range=medium_term').then(j => (j && j.items) || []),
      spotifyPages(username, '/me/following?type=artist&limit=50', 4),
      spotifyPages(username, '/me/albums?limit=50', 4)
    ]);
    const artists = new Map();
    top.forEach((a, i) => artists.set(a.id, { id: a.id, name: a.name || '', image: spotifyImg(a.images), genres: (a.genres || []).slice(0, 3), top: i + 1, followed: false, url: (a.external_urls || {}).spotify || '' }));
    followed.forEach(a => {
      const cur = artists.get(a.id);
      if (cur) cur.followed = true;
      else artists.set(a.id, { id: a.id, name: a.name || '', image: spotifyImg(a.images), genres: (a.genres || []).slice(0, 3), top: 0, followed: true, url: (a.external_urls || {}).spotify || '' });
    });
    const albums = saved.map(x => x && x.album).filter(Boolean).map(al => ({ id: al.id, title: al.name || '', artist: ((al.artists || [])[0] || {}).name || '',
      year: String(al.release_date || '').slice(0, 4), type: al.album_type || 'album', image: spotifyImg(al.images), url: (al.external_urls || {}).spotify || '' }));
    return { fetchedAt: Date.now(), artists: [...artists.values()], albums };
  });
}
function musicKey (s) { return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ''); }
function albumKey (s) { return musicKey(String(s || '').replace(/\s*[(\[][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '')); }
async function spotifyLibrary (me, refresh) {
  if (refresh) memoClear('spotify:lib:' + me.username.toLowerCase());
  const raw = await spotifyLibraryRaw(me.username);
  const lid = arrConfigured('lidarr');
  const [libA, libB] = lid ? await Promise.all([lidarrLibArtists().catch(() => []), lidarrLibAlbums().catch(() => [])]) : [[], []];
  const byName = new Map(), byId = new Map();
  (Array.isArray(libA) ? libA : []).forEach(a => { byName.set(musicKey(a.artistName), a); byId.set(a.id, a); });
  const albumIdx = new Map();
  (Array.isArray(libB) ? libB : []).forEach(al => {
    const art = (al.artist && al.artist.artistName) || (byId.get(al.artistId) || {}).artistName || '';
    albumIdx.set(musicKey(art) + '|' + albumKey(al.title), al);
  });
  const artists = raw.artists.map(a => { const l = byName.get(musicKey(a.name)); return Object.assign({}, a, { inLibrary: !!l, libraryId: l ? l.id : null }); });
  artists.sort((x, y) => (x.top || 999) - (y.top || 999) || x.name.localeCompare(y.name));
  const albums = raw.albums.map(al => {
    const l = albumIdx.get(musicKey(al.artist) + '|' + albumKey(al.title));
    const st = (l && l.statistics) || {};
    const artistLib = byName.get(musicKey(al.artist));
    return Object.assign({}, al, { inLibrary: !!(l && (l.monitored || st.trackFileCount > 0)), hasFiles: !!(st.trackFileCount > 0),
      artistInLibrary: !!artistLib, artistLibraryId: artistLib ? artistLib.id : null });
  });
  return Object.assign(spotifyPublicStatus(me), { fetchedAt: raw.fetchedAt, artists, albums });
}
async function spotifyRequest (b, me, req) {
  if (!arrConfigured('lidarr')) return { status: 400, body: { ok: false, message: 'Lidarr isn’t set up, so music can’t be requested yet.' } };
  if (!addAllowed(me, 'lidarr')) return { status: 403, body: { ok: false, message: addDeniedMessage('lidarr') } };
  if (b.kind === 'album') {
    const artist = String(b.artist || ''), title = String(b.title || '');
    if (!artist || !title) return { status: 400, body: { ok: false, message: 'Missing album or artist' } };
    const list = await arrJson('lidarr', '/api/v1/album/lookup?term=' + encodeURIComponent(artist + ' ' + title.replace(/\s*[(\[][^)\]]*[)\]]/g, '')));
    const cands = (Array.isArray(list) ? list : []).filter(x => musicKey((x.artist || {}).artistName) === musicKey(artist));
    const hit = cands.find(x => albumKey(x.title) === albumKey(title)) ||
      cands.find(x => albumKey(x.title).startsWith(albumKey(title)) || albumKey(title).startsWith(albumKey(x.title)));
    if (!hit) return { status: 404, body: { ok: false, message: 'Lidarr couldn’t find “' + title + '” by ' + artist + ' on MusicBrainz.' } };
    rememberLookup('album', String(hit.foreignAlbumId), hit);
    return musicAdd({ kind: 'album', foreignAlbumId: hit.foreignAlbumId }, me, req);
  }
  const name = String(b.name || '');
  if (!name) return { status: 400, body: { ok: false, message: 'Missing artist' } };
  const list = await arrJson('lidarr', '/api/v1/artist/lookup?term=' + encodeURIComponent(name));
  const hit = (Array.isArray(list) ? list : []).find(x => musicKey(x.artistName) === musicKey(name));
  if (!hit) return { status: 404, body: { ok: false, message: 'Lidarr couldn’t find “' + name + '” on MusicBrainz.' } };
  rememberLookup('artist', String(hit.foreignArtistId), hit);
  return musicAdd({ kind: 'artist', foreignArtistId: hit.foreignArtistId }, me, req);
}
async function spotifyRoute (sub, method, b, me, req, u) {
  const fail = e => ({ status: e.status && e.status >= 400 && e.status < 600 ? e.status : 502, body: { ok: false, code: e.code || '', message: e.message } });
  try {
    if (sub === '/status' && method === 'GET') return { status: 200, body: spotifyPublicStatus(me) };
    if (sub === '/link' && method === 'POST') {
      if (!spotifyConfigured()) return { status: 400, body: { ok: false, message: 'Spotify isn’t set up yet. An admin can add it in Settings.' } };
      for (const [k, v] of _spotifyStates) if (Date.now() - v.at > SPOTIFY_STATE_MS) _spotifyStates.delete(k);
      const state = crypto.randomBytes(18).toString('base64url'), redirect = spotifyRedirect(req);
      _spotifyStates.set(state, { username: me.username, redirect, at: Date.now() });
      const qs = new URLSearchParams({ client_id: spotifyCfg().clientId, response_type: 'code', redirect_uri: redirect, scope: SPOTIFY_SCOPES, state, show_dialog: 'true' });
      return { status: 200, body: { ok: true, url: SPOTIFY_ACCOUNTS + '/authorize?' + qs.toString(), redirectUri: redirect } };
    }
    if (sub === '/complete' && method === 'POST') {
      // For when Spotify's return address doesn't open on this device: paste it here.
      let q; try { q = new URL(String(b.url || '').trim(), 'http://x').searchParams; } catch (_) { q = null; }
      if (!q || !q.get('state')) return { status: 400, body: { ok: false, message: 'Paste the whole address from the page Spotify sent you to (it contains “code=” and “state=”).' } };
      await spotifyFinishLink(q.get('state'), q.get('code'), q.get('error'), me.username);
      return { status: 200, body: Object.assign({ ok: true }, spotifyPublicStatus(me)) };
    }
    if (sub === '/unlink' && method === 'POST') { setUserSpotify(me.username, null); return { status: 200, body: Object.assign({ ok: true }, spotifyPublicStatus(me)) }; }
    if (sub === '/library' && method === 'GET') {
      if (!spotifyConfigured()) return { status: 400, body: { ok: false, message: 'Spotify isn’t set up yet.' } };
      return { status: 200, body: await spotifyLibrary(me, u.searchParams.get('refresh') === '1') };
    }
    if (sub === '/request' && method === 'POST') {
      return await spotifyRequest(b, me, req);   // marks are recomputed from Lidarr on every library call
    }
  } catch (e) {
    if (!['not_linked', 'forbidden'].includes(e.code)) logError('spotify', e.message, me.username);
    return fail(e);
  }
  return null;
}

// Full Radarr/Sonarr lists for the 2.0 hub and Universal Search. Cached for 90s and
// dropped immediately by invalidateLive() on adds/edits/webhooks, so typing in search
// no longer re-downloads the whole library on every keystroke.
const V2_LIST_TTL_MS = 90 * 1000;
function v2ArrList (svc, pathName) {
  return memo('arrlist:' + svc + ':' + pathName, V2_LIST_TTL_MS, async () => {
    // A failed read yields an empty list flagged ok:false (with the reason) so it is not cached and the hub can say so.
    // Whole-library lists can be slow on big Radarr/Sonarr installs, so this read gets more time than usual,
    // and a paged answer ({records:[…]}) is accepted as well as a plain array.
    const fail = why => Object.assign([], { ok: false, error: why });
    const cfg = readConfig()[svc] || {};
    if (!cfg.url || !cfg.apiKey) return Object.assign([], { ok: false, error: '', off: true });
    const get = async sub => {
      const up = await upstream(normUrl(cfg.url) + sub, { headers: { 'X-Api-Key': cfg.apiKey, Accept: 'application/json' }, timeout: 120000 });
      if (up.status >= 400) throw new Error('answered HTTP ' + up.status);
      return JSON.parse(up.body.toString('utf8'));
    };
    try {
      const first = unwrapArrList(await get('/api/v3/' + pathName));
      if (!first.items) return fail('gave an answer MEDIARR doesn’t understand');
      const all = first.items.slice();
      if (first.paged) for (let page = 2; all.length < (first.total || 0) && page <= 200; page++) {
        const u = unwrapArrList(await get('/api/v3/' + pathName + '?page=' + page + '&pageSize=' + (first.items.length || 100)));
        if (!u.items || !u.items.length) break;
        all.push.apply(all, u.items);
      }
      return all;
    } catch (e) {
      return fail(/timed? ?out|ETIMEDOUT|aborted/i.test(e.message) ? 'took longer than 2 minutes to answer' : e.message || 'didn’t answer');
    }
  });
}
function v2MovieState (m) {
  const has=!!(m.hasFile || Number(m.sizeOnDisk)>0 || m.movieFile);
  return { service:'radarr', type:'movie', id:m.id, title:m.title||'', year:m.year||'', monitored:m.monitored!==false, hasFile:has, size:Number(m.sizeOnDisk)||Number(m.movieFile&&m.movieFile.size)||0,
    state:has?'verified':(m.monitored===false?'unmonitored':'missing'), path:m.path||'', quality:(m.movieFile&&m.movieFile.quality&&m.movieFile.quality.quality&&m.movieFile.quality.quality.name)||'' };
}
function v2SeriesState (s) {
  const stats=s.statistics||{}, files=Number(stats.episodeFileCount)||0, total=Number(stats.episodeCount)||0;
  const missing=Math.max(0,total-files);
  return { service:'sonarr', type:'series', id:s.id, title:s.title||'', year:s.year||'', monitored:s.monitored!==false, hasFile:files>0, files,total,missing,size:Number(stats.sizeOnDisk)||0,
    state:s.monitored===false?'unmonitored':(missing>0?'missing':'verified'), path:s.path||'', network:s.network||'' };
}
async function v2Intelligence (me) {
  const [movies,series,missing,activity,streams]=await Promise.all([
    v2ArrList('radarr','movie'), v2ArrList('sonarr','series'), fastMissingScan().catch(()=>({ok:false,series:[],episodes:0})),
    downloadActivitySnapshot(me,40).catch(()=>({summary:{},radarr:{items:[]},sonarr:{items:[]},sab:{}})),
    plexSessions(me.role==='admin').catch(()=>({configured:false,count:0,sessions:[]}))
  ]);
  const M=movies.map(v2MovieState), S=series.map(v2SeriesState);
  const missingMovies=M.filter(x=>x.state==='missing');
  const missingSeries=S.filter(x=>x.missing>0);
  const unmonitored=M.concat(S).filter(x=>x.state==='unmonitored');
  const storage={ moviesBytes:M.reduce((n,x)=>n+x.size,0), tvBytes:S.reduce((n,x)=>n+x.size,0) };
  storage.totalBytes=storage.moviesBytes+storage.tvBytes;
  const problems=[];
  for(const x of missingMovies.slice(0,80))problems.push({kind:'missing-movie',severity:'warn',service:'radarr',id:x.id,title:x.title,detail:'Movie is monitored but no file is recorded on disk',action:'search'});
  const missMap=new Map((missing.series||[]).map(x=>[Number(x.id),x]));
  for(const x of missingSeries.slice(0,80)){const z=missMap.get(Number(x.id));problems.push({kind:'missing-episodes',severity:'warn',service:'sonarr',id:x.id,title:x.title,detail:(z?z.count:x.missing)+' aired monitored episode(s) missing',action:'search'});}
  for(const x of unmonitored.slice(0,40))problems.push({kind:'unmonitored',severity:'info',service:x.service,id:x.id,title:x.title,detail:'Not monitored',action:''});
  const adds=(readAdds().adds||[]).slice(0,120).map(a=>({ts:a.ts||0,title:a.title||'',service:a.service||'',type:a.type||'',username:a.username||'',year:a.year||''}));
  const progress=watchContinueForUser(me.username,20);
  return {
    generatedAt:Date.now(), version:APP_VERSION,
    summary:{movies:M.length,series:S.length,missingMovies:missingMovies.length,missingEpisodes:Number(missing.episodes)||missingSeries.reduce((n,x)=>n+x.missing,0),problems:problems.length,activeDownloads:Number(activity.summary&&activity.summary.active)||0,plexStreams:Number(streams.count)||0,storageBytes:storage.totalBytes},
    storage, problems, movies:M, series:S, requests:adds, continueWatching:progress,
    pipeline:{activity:activity.summary||{},recent:(activity.recent||[]).slice(0,30),requests:adds.slice(0,30)},
    services:healthState.services||{},
    // could Radarr/Sonarr be read? (an unreadable list would otherwise look like "nothing missing")
    sources:{ radarr:movies.ok===false&&!movies.off?{ok:false,error:movies.error||'didn’t answer'}:{ok:!movies.off,count:movies.length}, sonarr:series.ok===false&&!series.off?{ok:false,error:series.error||'didn’t answer'}:{ok:!series.off,count:series.length} }
  };
}
async function v2UniversalSearch (q) {
  q=String(q||'').trim(); if(q.length<2)return {items:[]};
  const nq=normTitle(q);
  const [movies,series,tm]=await Promise.all([
    v2ArrList('radarr','movie'),v2ArrList('sonarr','series'),
    tmdbJson('/search/multi?query='+encodeURIComponent(q)+'&include_adult=false').catch(()=>null)
  ]);
  const items=[];
  for(const m of movies)if(normTitle(m.title).includes(nq))items.push(Object.assign(v2MovieState(m),{source:'library'}));
  for(const s of series)if(normTitle(s.title).includes(nq))items.push(Object.assign(v2SeriesState(s),{source:'library'}));
  for(const x of ((tm&&tm.results)||[]).slice(0,20)){
    if(!['movie','tv'].includes(x.media_type))continue;
    const title=x.title||x.name||'', year=String(x.release_date||x.first_air_date||'').slice(0,4);
    const exists=items.some(y=>normTitle(y.title)===normTitle(title) && (!year||!y.year||String(y.year)===year));
    if(!exists)items.push({source:'tmdb',type:x.media_type==='tv'?'series':'movie',title,year,tmdbId:x.id,poster:x.poster_path||'',state:'available-to-add'});
  }
  return {items:items.slice(0,50)};
}
function v2Requests (me) {
  let list=(readAdds().adds||[]).filter(a=>ARR_SERVICES.includes(a.service));
  if(me.role!=='admin')list=list.filter(a=>String(a.username||'')===me.username);
  return list.slice(0,300).map(a=>({ts:a.ts||0,title:a.title||'',year:a.year||'',service:a.service||'',type:a.type||'',username:a.username||'',role:a.role||''}));
}
async function v2Repair (body) {
  const svc=body.service==='sonarr'?'sonarr':'radarr', id=Number(body.id);
  if(!id)return {ok:false,message:'Missing library item id'};
  if(svc==='radarr')return arrCommand('radarr',{name:'MoviesSearch',movieIds:[id]});
  const eps=await seriesEpisodes(id); if(!eps.ok)return {ok:false,message:'Could not read Sonarr episodes'};
  const ids=missingFrom(eps.items).map(e=>Number(e.id)).filter(Boolean);
  if(!ids.length)return {ok:true,message:'No aired monitored episodes are missing'};
  let searched=0;
  for(let i=0;i<ids.length;i+=100){const r=await arrCommand('sonarr',{name:'EpisodeSearch',episodeIds:ids.slice(i,i+100)});if(!r.ok)return r;searched+=Math.min(100,ids.length-i);}
  return {ok:true,message:'Queued '+searched+' missing episode search(es)'};
}
async function v2AutomationRun (modeOverride) {
  const st=v2State(), cfg=st.automation||{}, mode=modeOverride||cfg.mode||'report';
  const [movies,miss]=await Promise.all([v2ArrList('radarr','movie'),fastMissingScan().catch(()=>({ok:false,series:[],episodes:0}))]);
  const missingMovies=movies.map(v2MovieState).filter(x=>x.state==='missing');
  const result={at:Date.now(),mode,missingMovies:missingMovies.length,missingEpisodes:Number(miss.episodes)||0,actions:[]};
  if(movies.ok===false&&!movies.off)result.radarrError='Couldn’t read Radarr: it '+(movies.error||'didn’t answer');
  if(mode==='repair'){
    if(cfg.searchMissingMovies!==false)for(const x of missingMovies.slice(0,25)){const r=await arrCommand('radarr',{name:'MoviesSearch',movieIds:[Number(x.id)]});result.actions.push({service:'radarr',title:x.title,ok:r.ok,action:'search'});}
    if(cfg.searchMissingEpisodes!==false)for(const x of (miss.series||[]).slice(0,25)){const r=await v2Repair({service:'sonarr',id:x.id});result.actions.push({service:'sonarr',title:x.title,ok:r.ok,action:'search missing episodes'});}
  }
  st.automation.lastRun=result.at; st.automation.lastResult=result; v2Save();
  return result;
}
let v2AutomationBusy=false;
async function v2AutomationTick(){
  const a=v2State().automation||{}; if(!a.enabled||a.mode!=='repair'||v2AutomationBusy)return;
  const mins=Math.max(15,Number(a.intervalMinutes)||60); if(Date.now()-Number(a.lastRun||0)<mins*60000)return;
  v2AutomationBusy=true; try{await v2AutomationRun('repair');}catch(e){logError('v2-automation',e.message,'scheduled');}finally{v2AutomationBusy=false;}
}
setInterval(()=>{v2AutomationTick().catch(()=>{});},60000).unref?.();

/* ---------- GitHub release / self-update ----------
   GitHub Releases are the update source. Official release images bake the source
   repository into MEDIARR_UPDATE_REPO. Source/local builds can set it in Admin.
   Docker self-update is performed by a short-lived helper container because a
   process cannot safely remove and replace the container it is running inside. */
let _updateReleaseCache = { key: '', at: 0, value: null };
function normalizeUpdateRepo (raw) {
  const x = String(raw || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(x) ? x : '';
}
function updateRepo () { return normalizeUpdateRepo(UPDATE_REPO_ENV || ((readConfig().update || {}).repo)); }
function cleanVersion (v) { return String(v || '').trim().replace(/^v/i, '').split('+')[0]; }
function versionParts (v) {
  const m = cleanVersion(v).match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] || ''] : null;
}
function compareVersions (a, b) {
  const A = versionParts(a), B = versionParts(b); if (!A || !B) return String(a).localeCompare(String(b));
  for (let i=0;i<3;i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1;
  if (A[3] === B[3]) return 0; if (!A[3]) return 1; if (!B[3]) return -1;
  return A[3].localeCompare(B[3], undefined, { numeric: true, sensitivity: 'base' });
}
async function githubLatestRelease (force) {
  const repo = updateRepo();
  if (!repo) throw new Error('No GitHub update repository is configured');
  const key = repo.toLowerCase();
  if (!force && _updateReleaseCache.key === key && _updateReleaseCache.value && Date.now() - _updateReleaseCache.at < 5 * 60 * 1000) return _updateReleaseCache.value;
  const url = UPDATE_API_BASE + '/repos/' + repo + '/releases/latest';
  const r = await upstream(url, { headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'MEDIARR/' + APP_VERSION, 'X-GitHub-Api-Version': '2022-11-28' }, timeout: 15000 });
  if (r.status === 404) throw new Error('No published GitHub Release was found for ' + repo);
  if (r.status >= 400) throw new Error('GitHub returned HTTP ' + r.status);
  let d = null; try { d = JSON.parse(r.body.toString('utf8')); } catch (_) { throw new Error('GitHub returned an invalid release response'); }
  const version = cleanVersion(d.tag_name || d.name || '');
  if (!versionParts(version)) throw new Error('Latest GitHub release does not use a semantic version tag such as v1.3.0');
  const assets = Array.isArray(d.assets) ? d.assets.map(a => ({ name: a.name || '', url: a.browser_download_url || '', bytes: Number(a.size)||0 })).filter(a => a.url) : [];
  const value = { repo, version, tag: d.tag_name || ('v' + version), name: d.name || d.tag_name || version, notes: String(d.body || '').slice(0, 20000), publishedAt: d.published_at || '', url: d.html_url || ('https://github.com/' + repo + '/releases/latest'), assets, image: 'ghcr.io/' + repo.toLowerCase() + ':' + version };
  _updateReleaseCache = { key, at: Date.now(), value }; return value;
}
/* ---------- where is MEDIARR running? ----------
   "Is this Docker?" is answered from inside the container (the official image says so in
   MEDIARR_RUNTIME, plus /.dockerenv, cgroups and mount info), so it never depends on the
   Docker socket. "Which container am I?" is only needed for one-click updates and Docker
   Controls; it tries the container ID from mount info, MEDIARR_CONTAINER_NAME and the
   hostname, verifies each candidate, and remembers the answer for the life of the process
   (a running container's ID, image and mounts don't change). */
const PROC_ROOT = process.env.MEDIARR_PROC_ROOT || '/proc';
const FS_ROOT = process.env.MEDIARR_FS_ROOT || '';
let _runtimeInfo = null;
function readSmall (f) { try { return fs.readFileSync(f, 'utf8').slice(0, 512 * 1024); } catch (_) { return ''; } }
function containerIdsFromProc () {
  const ids = [];
  // Docker/Podman bind-mount /etc/hostname, /etc/hosts and /etc/resolv.conf from the container's own folder.
  const mi = readSmall(PROC_ROOT + '/self/mountinfo');
  for (const m of mi.matchAll(/\/([0-9a-f]{64})\/(?:userdata\/)?(?:hostname|hosts|resolv\.conf)(?=\s)/g)) ids.push(m[1]);
  // cgroup v1 (and v2 without a private cgroup namespace): .../docker/<id>, docker-<id>.scope, libpod-<id>…
  for (const f of ['/self/cgroup', '/1/cgroup']) {
    for (const m of readSmall(PROC_ROOT + f).matchAll(/(?:docker[-/]|libpod-|crio-|cri-containerd-)([0-9a-f]{64})/g)) ids.push(m[1]);
  }
  return [...new Set(ids)];
}
function detectRuntime () {
  if (_runtimeInfo) return _runtimeInfo;
  const forced = String(process.env.MEDIARR_RUNTIME || '').trim().toLowerCase();
  const signals = [];
  if (forced === 'docker' || forced === 'podman') signals.push('image');
  if (fs.existsSync(FS_ROOT + '/.dockerenv')) signals.push('dockerenv');
  const podman = fs.existsSync(FS_ROOT + '/run/.containerenv');
  if (podman) signals.push('containerenv');
  const cg = readSmall(PROC_ROOT + '/1/cgroup') + readSmall(PROC_ROOT + '/self/cgroup');
  if (/docker|kubepods|containerd|libpod/i.test(cg)) signals.push('cgroup');
  const ids = containerIdsFromProc();
  if (ids.length) signals.push('mountinfo');
  const container = forced === 'node' ? false : signals.length > 0;
  const kind = !container ? 'node' : (forced === 'podman' || podman || /libpod/i.test(cg)) ? 'podman' : /kubepods/i.test(cg) ? 'kubernetes' : 'docker';
  _runtimeInfo = { container, kind, label: { docker: 'Docker', podman: 'Podman', kubernetes: 'Kubernetes', node: 'Node.js' }[kind], signals, ids };
  return _runtimeInfo;
}
let _selfInspect = null, _selfLookupError = '';
const systemMonitor = require('./system-monitor').createSystemMonitor({
  procRoot: PROC_ROOT, fsRoot: FS_ROOT, runtime: () => detectRuntime(),
  dockerAvailable: () => fs.existsSync(DOCKER_SOCKET), dockerApi: (m, p, t) => dockerApi(m, p, t),
  selfId: async () => { const i = await dockerSelfInspect(); return i && i.Id; }
});
async function dockerInspectOnce (ref) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return (await dockerApi('GET', '/containers/' + encodeURIComponent(ref) + '/json', 10000)).data || null; }
    catch (e) {
      if (e.statusCode === 404) return null;   // no such container: try the next candidate
      _selfLookupError = /EACCES|permission denied/i.test(e.message) ? 'permission' : 'unreachable';
      if (attempt === 0) await new Promise(r => setTimeout(r, 600));
    }
  }
  return null;
}
async function dockerSelfInspect () {
  if (_selfInspect) return _selfInspect;
  if (!fs.existsSync(DOCKER_SOCKET)) { _selfLookupError = 'no-socket'; return null; }
  _selfLookupError = '';
  const rt = detectRuntime(), host = String(os.hostname() || '').trim();
  const isMe = c => !!(c && c.Id && (rt.ids.length ? rt.ids.includes(c.Id)
    : ((host && String(c.Id).startsWith(host)) || (c.Config && c.Config.Hostname && c.Config.Hostname === host))));
  const named = String(process.env.MEDIARR_CONTAINER_NAME || '').trim();
  const tries = [...rt.ids];
  if (named) tries.push(named);
  if (host) tries.push(host);
  for (const ref of [...new Set(tries)]) {
    const c = await dockerInspectOnce(ref);
    if (!c) { if (_selfLookupError) break; continue; }
    // A name from the environment is trusted unless mount info proves it is another container.
    if (isMe(c) || (ref === named && !rt.ids.length)) { _selfInspect = c; return c; }
  }
  if (!_selfLookupError && !rt.ids.length) {
    // Last resort (e.g. host networking without mount info): exactly one running MEDIARR of this version.
    try {
      const list = (await dockerApi('GET', '/containers/json', 10000)).data || [];
      const hits = [];
      for (const it of list.filter(x => /mediarr/i.test(String(x.Image || '')) && !/updater/i.test(((x.Names || [])[0]) || ''))) {
        const c = await dockerInspectOnce(it.Id);
        const env = (c && c.Config && c.Config.Env) || [];
        if (c && env.includes('MEDIARR_VERSION=' + APP_VERSION) && (!host || (c.Config.Hostname === host) || String(c.Id).startsWith(host))) hits.push(c);
      }
      if (hits.length === 1) { _selfInspect = hits[0]; return hits[0]; }
    } catch (e) { _selfLookupError = /EACCES|permission denied/i.test(e.message) ? 'permission' : 'unreachable'; }
  }
  if (!_selfLookupError) _selfLookupError = 'not-found';
  return null;
}
function selfLookupReason () {
  const manual = ' Until then, update with: docker compose pull && docker compose up -d';
  if (_selfLookupError === 'no-socket') return 'MEDIARR is running in Docker, but the Docker socket isn’t mounted, so it can’t replace its own container. Mount ' + DOCKER_SOCKET + ' as in the included docker-compose.yml to enable one-click updates.' + manual;
  if (_selfLookupError === 'permission') return 'MEDIARR is running in Docker, but it isn’t allowed to use the Docker socket. Recreate the container so its startup script can grant access, or run it as a user in the socket’s group.' + manual;
  if (_selfLookupError === 'unreachable') return 'MEDIARR is running in Docker, but the Docker API didn’t answer just now. Select Check now to try again.' + manual;
  return 'MEDIARR is running in Docker, but couldn’t identify its own container through the Docker socket. Add MEDIARR_CONTAINER_NAME with the container’s name (for example mediarr) to its environment and recreate it.' + manual;
}
function dockerSocketHostSource (inspect) {
  const mounts = (inspect && inspect.Mounts) || [];
  const m = mounts.find(x => String(x.Destination || '') === DOCKER_SOCKET);
  return m && m.Source ? String(m.Source) : '';
}
async function updateStatus (force) {
  const cfg = readConfig().update || DEFAULT_CONFIG.update;
  const repo = updateRepo();
  const rt = detectRuntime();
  const self = await dockerSelfInspect();
  const socketSource = dockerSocketHostSource(self);
  const inDocker = rt.container || !!self;
  const base = { currentVersion: APP_VERSION, repo, enabled: cfg.enabled !== false, updateAvailable: false,
    docker: inDocker, runtime: inDocker ? (rt.container ? rt.label : 'Docker') : 'Node.js', runtimeSignals: rt.signals,
    containerFound: !!self, containerName: self ? String(self.Name || '').replace(/^\//, '') : '',
    currentImage: self && self.Config ? self.Config.Image || '' : '', canAutoUpdate: false,
    autoUpdateReason: '', sourceLockedByImage: !!UPDATE_REPO_ENV };
  // How MEDIARR can be updated doesn't depend on GitHub, so work it out first.
  if (!inDocker) base.autoUpdateReason = 'MEDIARR is running directly with Node.js, so it can’t update itself. Update it with git pull or the release ZIP, then restart it.';
  else if (!self) base.autoUpdateReason = selfLookupReason();
  else if (!socketSource) base.autoUpdateReason = 'The Docker socket is not a host bind mount MEDIARR can pass to the updater';
  else base.canAutoUpdate = true;
  if (!base.enabled) { base.message = 'Update checks are disabled'; return base; }
  if (!repo) { base.message = 'Set the GitHub repository (owner/repository) to enable update checks'; return base; }
  try {
    const latest = await githubLatestRelease(!!force); base.latest = latest;
    base.updateAvailable = compareVersions(APP_VERSION, latest.version) < 0;
    return base;
  } catch (e) { base.message = e.message; return base; }
}
async function pullDockerImage (image) {
  const i = String(image || ''); const at = i.lastIndexOf(':');
  if (!/^ghcr\.io\//i.test(i) || at <= 'ghcr.io/'.length) throw new Error('Refusing to pull a non-GHCR update image');
  const from = i.slice(0, at), tag = i.slice(at + 1);
  const v = await dockerApiVersion();
  const r = await dockerRawRequest('POST', '/v' + v + '/images/create?fromImage=' + encodeURIComponent(from) + '&tag=' + encodeURIComponent(tag), 10 * 60 * 1000);
  if (r.status < 200 || r.status >= 300) throw new Error((r.data && r.data.message) || ('Docker image pull failed (HTTP ' + r.status + ')'));
  const errLine = String(r.body || '').split(/\r?\n/).filter(Boolean).map(x => { try { return JSON.parse(x); } catch (_) { return null; } }).find(x => x && (x.error || x.errorDetail));
  if (errLine) throw new Error(errLine.error || (errLine.errorDetail && errLine.errorDetail.message) || 'Docker image pull failed');
  return true;
}
async function launchUpdateHelper (targetImage, release) {
  const self = await dockerSelfInspect(); if (!self) throw new Error('MEDIARR is not running in a Docker container visible through this socket');
  const socketSource = dockerSocketHostSource(self); if (!socketSource) throw new Error('Could not identify the host Docker socket mount');
  const selfId = self.Id, helperName = 'mediarr-updater-' + Date.now();
  const body = {
    Image: (self.Config && self.Config.Image) || '',
    Cmd: ['node', '/app/update-helper.js'],
    Env: [
      'DOCKER_SOCKET=' + DOCKER_SOCKET,
      'MEDIARR_UPDATE_SELF_ID=' + selfId,
      'MEDIARR_UPDATE_TARGET_IMAGE=' + targetImage,
      'MEDIARR_UPDATE_TARGET_VERSION=' + cleanVersion(release.version || ''),
      'MEDIARR_UPDATE_OLD_VERSION=' + APP_VERSION
    ],
    HostConfig: { AutoRemove: true, Binds: [socketSource + ':' + DOCKER_SOCKET], RestartPolicy: { Name: 'no' } }
  };
  if (!body.Image) throw new Error('Could not determine the current MEDIARR Docker image');
  const v = await dockerApiVersion();
  const created = await dockerRawRequest('POST', '/v' + v + '/containers/create?name=' + encodeURIComponent(helperName), 15000, body);
  if (created.status < 200 || created.status >= 300 || !created.data || !created.data.Id) throw new Error((created.data && created.data.message) || 'Could not create update helper');
  const started = await dockerRawRequest('POST', '/v' + v + '/containers/' + encodeURIComponent(created.data.Id) + '/start', 15000);
  if (![204,304].includes(started.status)) throw new Error((started.data && started.data.message) || 'Could not start update helper');
  return { helper: String(created.data.Id).slice(0,12), targetImage };
}

/* ---------- system info & admin-defined commands ----------
   Deliberately conservative: commands are stored server-side by an admin and run by id.
   The API never accepts a command string from a request, so this can't become a remote shell. */
function systemInfo () {
  const plat = os.platform();
  const info = {
    platform: plat,
    prettyPlatform: plat === 'linux' ? 'Linux' : plat === 'darwin' ? 'macOS' : plat === 'win32' ? 'Windows' : plat,
    arch: os.arch(), release: os.release(), hostname: os.hostname(),
    node: process.version, uptimeSeconds: Math.round(os.uptime()),
    cpus: (os.cpus() || []).length,
    totalMemMB: Math.round(os.totalmem() / 1048576),
    freeMemMB: Math.round(os.freemem() / 1048576),
    pid: process.pid,
    canRunCommands: plat !== 'win32' || true
  };
  if (plat === 'linux') {
    try {
      const rel = fs.readFileSync('/etc/os-release', 'utf8');
      const get = k => { const m = new RegExp('^' + k + '="?([^"\n]*)"?', 'm').exec(rel); return m ? m[1] : ''; };
      info.distro = get('PRETTY_NAME') || get('NAME');
      info.distroId = get('ID');
    } catch (e) {}
    // container hints — useful because systemctl often isn't available inside one
    try {
      const rt = detectRuntime();
      if (rt.container) info.container = rt.kind;
      else if (fs.existsSync('/run/systemd/container')) info.container = fs.readFileSync('/run/systemd/container', 'utf8').trim();
      else if (/lxc/i.test(readSmall(PROC_ROOT + '/1/cgroup'))) info.container = 'lxc';
    } catch (e) {}
    info.hasSystemd = fs.existsSync('/run/systemd/system');
  }
  if (typeof process.getuid === 'function') {
    info.uid = process.getuid();
    info.runningAsRoot = process.getuid() === 0;
    try { info.user = os.userInfo().username; } catch (e) {}
  }
  return info;
}
// Can we sudo without being prompted for a password?
function sudoCheck () {
  if (os.platform() === 'win32') return { available: false, passwordless: false, reason: 'not applicable on Windows' };
  try {
    const which = spawnSync('sh', ['-c', 'command -v sudo'], { timeout: 4000 });
    if (!which.stdout || !String(which.stdout).trim()) return { available: false, passwordless: false, reason: 'sudo is not installed' };
  } catch (e) { return { available: false, passwordless: false, reason: 'could not check for sudo' }; }
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    return { available: true, passwordless: true, reason: 'already running as root — sudo not needed' };
  }
  try {
    const r = spawnSync('sudo', ['-n', 'true'], { timeout: 5000 });
    if (r.status === 0) return { available: true, passwordless: true, reason: 'passwordless sudo works' };
    return { available: true, passwordless: false, reason: 'sudo needs a password — MEDIARR can\'t supply one' };
  } catch (e) { return { available: true, passwordless: false, reason: 'sudo check failed' }; }
}
// Does this command look like it needs elevated rights?
function commandNeedsRoot (cmd) {
  const c = String(cmd || '');
  if (/^\s*sudo\b/.test(c)) return { needsRoot: true, why: 'starts with sudo' };
  if (/\bsystemctl\s+(restart|start|stop|reload|enable|disable)\b/.test(c)) return { needsRoot: true, why: 'systemctl service control' };
  if (/\bservice\s+\S+\s+(restart|start|stop)\b/.test(c)) return { needsRoot: true, why: 'service control' };
  if (/\b(apt|apt-get|dnf|yum|pacman)\b/.test(c)) return { needsRoot: true, why: 'package manager' };
  if (/\b(reboot|shutdown|poweroff)\b/.test(c)) return { needsRoot: true, why: 'system power command' };
  if (/\bmount\b|\bumount\b/.test(c)) return { needsRoot: true, why: 'mount command' };
  if (/^\s*(docker|podman)\b/.test(c)) return { needsRoot: false, why: 'docker — needs group membership rather than sudo' };
  return { needsRoot: false, why: '' };
}
const SHELL_LOG = [];
function runSavedCommand (entry, me, cb) {
  const started = Date.now();
  const child = spawn('/bin/sh', ['-c', entry.cmd], {
    cwd: ROOT,
    env: Object.assign({}, process.env),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let out = '', err = '', capped = false;
  const CAP = 64 * 1024;
  const grab = (buf, which) => {
    const t = buf.toString('utf8');
    if (which === 'o') { if (out.length < CAP) out += t; else capped = true; }
    else { if (err.length < CAP) err += t; else capped = true; }
  };
  child.stdout.on('data', b => grab(b, 'o'));
  child.stderr.on('data', b => grab(b, 'e'));
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} }, 120000);
  let done = false;
  const finish = (code, signal) => {
    if (done) return; done = true;
    clearTimeout(timer);
    const rec = {
      ts: started, ms: Date.now() - started, name: entry.name, cmd: entry.cmd,
      user: me ? me.username : '', code: code == null ? null : code, signal: signal || null,
      out: (out + (err ? (out ? '\n' : '') + err : '')).slice(0, CAP) + (capped ? '\n…output truncated…' : '')
    };
    SHELL_LOG.unshift(rec); if (SHELL_LOG.length > 50) SHELL_LOG.length = 50;
    cb(rec);
  };
  child.on('error', e => finish(null, 'spawn failed: ' + e.message));
  child.on('close', (code, signal) => finish(code, signal));
}

/* ---------- RSS release feeds ---------- */
const RSS_PATH = path.join(DATA_DIR, 'rss.json');
let rssState = null, rssTimer = null, rssRunning = false;
function readRss () {
  if (rssState) return rssState;
  try { rssState = JSON.parse(fs.readFileSync(RSS_PATH, 'utf8')); }
  catch (e) { rssState = { seen: {}, log: [], lastRun: 0 }; }
  if (!rssState.seen) rssState.seen = {};
  if (!rssState.log) rssState.log = [];
  if (!rssState.reconcile) rssState.reconcile = {};
  return rssState;
}
function writeRss () { try { fs.writeFileSync(RSS_PATH, JSON.stringify(rssState)); } catch (e) {} }
function rssLog (icon, title, msg, extra) {
  const st = readRss();
  st.log.unshift(Object.assign({ ts: Date.now(), icon, title: title || '', msg: msg || '' }, extra || {}));
  if (st.log.length > 400) st.log.length = 400;
}
function decodeEnt (t) {
  return String(t || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .trim();
}
function tagText (block, name) {
  const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i').exec(block);
  return m ? decodeEnt(m[1]) : '';
}
// Pull items out of an RSS or Atom feed.
function parseFeed (xml) {
  const items = [];
  const blocks = String(xml).match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    const title = tagText(b, 'title');
    if (!title) continue;
    let guid = tagText(b, 'guid') || tagText(b, 'id') || tagText(b, 'link');
    if (!guid) {
      const l = /<link[^>]*href=["']([^"']+)["']/i.exec(b);
      guid = l ? l[1] : title;
    }
    items.push({ title, guid, date: tagText(b, 'pubDate') || tagText(b, 'updated') || tagText(b, 'published') || '' });
  }
  return items;
}
const RSS_JUNK = /\b(1080p|2160p|720p|480p|4k|uhd|hdr|hdr10|dolby|vision|dv|bluray|blu-ray|bdrip|brrip|web-?dl|web-?rip|webrip|hdtv|dvdrip|remux|x264|x265|h\.?264|h\.?265|hevc|avc|xvid|aac|ac3|eac3|dts|dtshd|truehd|atmos|ddp?5?\.?1|flac|mp3|10bit|8bit|proper|repack|extended|unrated|directors?\.?cut|imax|limited|internal|multi|dual|subbed|dubbed|complete|season|episode)\b/i;
/* Turn a scene release name into something we can look up.
   "The.Movie.Name.2021.1080p.BluRay.x264-GRP" -> { kind:'movie', title:'The Movie Name', year:'2021' }
   "Show.Name.S02E05.1080p.WEB-DL"             -> { kind:'series', title:'Show Name' }        */
function parseRelease (raw) {
  let name = String(raw || '').trim();
  if (!name) return null;
  name = name.replace(/^\[[^\]]*\]\s*/, '');            // leading [tag]
  name = name.replace(/\s*\((?:download|nzb|torrent)\)\s*$/i, '');
  const dotted = name.replace(/[_]+/g, '.').replace(/\s+/g, '.');

  // TV: SxxExx, Sxx, or a daily date
  let m = /^(.+?)\.S(\d{1,2})(?:E\d{1,3})?(?:[.\-]|$)/i.exec(dotted);
  if (m) return { kind: 'series', title: cleanTitle(m[1]), year: '' };
  m = /^(.+?)\.(\d{4})\.(\d{2})\.(\d{2})(?:[.\-]|$)/.exec(dotted);
  if (m) return { kind: 'series', title: cleanTitle(m[1]), year: '' };
  m = /^(.+?)\.Season[.\s]?(\d{1,2})(?:[.\-]|$)/i.exec(dotted);
  if (m) return { kind: 'series', title: cleanTitle(m[1]), year: '' };

  // Movie: title followed by a 4-digit year
  m = /^(.+?)\.((?:19|20)\d{2})(?:[.\-]|$)/.exec(dotted);
  if (m) return { kind: 'movie', title: cleanTitle(m[1]), year: m[2] };

  // No year — take everything before the first quality/source token
  const parts = dotted.split('.');
  const cut = parts.findIndex(p => RSS_JUNK.test(p));
  const head = (cut > 0 ? parts.slice(0, cut) : parts).join('.');
  const t = cleanTitle(head);
  return t && t.length > 1 ? { kind: 'movie', title: t, year: '' } : null;
}
function cleanTitle (s) {
  return String(s || '').replace(/\./g, ' ').replace(/\s+/g, ' ')
    .replace(/[\-–—:]+$/, '').trim();
}
// Decompress a response body if the server gzipped it.
function maybeGunzip (headers, buf) {
  const enc = String((headers && headers['content-encoding']) || '').toLowerCase();
  try {
    if (enc === 'gzip') return zlib.gunzipSync(buf);
    if (enc === 'deflate') return zlib.inflateSync(buf);
    if (enc === 'br' && zlib.brotliDecompressSync) return zlib.brotliDecompressSync(buf);
  } catch (e) { /* fall through to the raw bytes */ }
  return buf;
}
/* Feed hosts are fussy: many are behind a CDN, redirect http->https or /feed -> /feed/,
   gzip the response, and reject unknown user agents. Handle all of that. */
async function fetchFeed (url) {
  const headers = {
    // a browser-ish UA — plain "MEDIARR" gets refused by some CDNs
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8',
    'Accept-Encoding': 'gzip, deflate',
    'Accept-Language': 'en-US,en;q=0.9',
    Connection: 'close'
  };
  let target = url, hops = 0;
  try {
    while (hops < 5) {
      const up = await upstream(target, { headers, timeout: 30000 });
      if (up.status >= 300 && up.status < 400 && up.headers.location) {
        try { target = new URL(up.headers.location, target).toString(); } catch (e) { return { ok: false, message: 'bad redirect from the feed' }; }
        hops++; continue;
      }
      if (up.status === 403 || up.status === 503) {
        return { ok: false, message: 'HTTP ' + up.status + ' — the site is blocking automated requests (bot protection). Try the feed URL in a browser to confirm it loads.' };
      }
      if (up.status === 404) return { ok: false, message: 'HTTP 404 — feed not found at that URL (try adding or removing a trailing slash)' };
      if (up.status >= 400) return { ok: false, message: 'HTTP ' + up.status };
      const text = maybeGunzip(up.headers, up.body).toString('utf8');
      if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text)) {
        const ct = String(up.headers['content-type'] || '').split(';')[0];
        return { ok: false, message: 'that URL did not return a feed' + (ct ? ' (got ' + ct + ')' : '') + ' — check it ends in /feed/ or /rss' };
      }
      const items = parseFeed(text);
      if (!items.length) return { ok: false, message: 'feed loaded but contained no items' };
      return { ok: true, items };
    }
    return { ok: false, message: 'too many redirects' };
  } catch (e) {
    const m = String(e.message || e);
    if (/ENOTFOUND|EAI_AGAIN/.test(m)) return { ok: false, message: 'could not resolve that hostname — check the URL or your DNS' };
    if (/ECONNREFUSED/.test(m)) return { ok: false, message: 'connection refused' };
    if (/timed out|ETIMEDOUT/i.test(m)) return { ok: false, message: 'timed out — the feed host did not respond' };
    if (/certificate|SSL|TLS/i.test(m)) return { ok: false, message: 'TLS/certificate error reaching the feed' };
    return { ok: false, message: m };
  }
}
const RSS_SEARCH_COOLDOWN_MS = 6 * 3600 * 1000;
function rssSearchDue (st, key) {
  const r = st.reconcile[key] || {};
  return Date.now() - (Number(r.lastSearch) || 0) >= RSS_SEARCH_COOLDOWN_MS;
}
function rssRememberCheck (st, key, patch) {
  st.reconcile[key] = Object.assign({}, st.reconcile[key] || {}, patch || {}, { lastCheck: Date.now() });
}
function airedRegularEpisodes (episodes) {
  const now = Date.now();
  return (episodes || []).filter(e => {
    if (!e || Number(e.seasonNumber) <= 0) return false;
    const when = e.airDateUtc || e.airDate;
    return when && new Date(when).getTime() <= now;
  });
}
async function rssEnsureDownloaded (kind, id, title, st, stateKey) {
  if (!id) return { ok: false, message: 'missing Arr id' };
  const key = stateKey || (kind + ':' + id);
  if (kind === 'movie') {
    const got = await arrItem('radarr', id);
    if (!got.ok) return { ok: false, message: 'could not re-read movie from Radarr' };
    const mv = got.item || {};
    if (mv.hasFile || Number(mv.sizeOnDisk) > 0 || mv.movieFile) {
      const prev = st.reconcile[key] || {};
      if (Number(prev.missing) > 0) {
        notify('pastDownloaded', '⬇ ' + (mv.title || title),
          'A movie that MEDIARR previously found missing is now downloaded and present on disk.', 'good',
          { svc: 'radarr', item: mv, quality: mv.movieFile && mv.movieFile.quality && mv.movieFile.quality.quality ? mv.movieFile.quality.quality.name : '', size: mv.movieFile && mv.movieFile.size || 0 });
      }
      rssRememberCheck(st, key, { complete: true, missing: 0, title: mv.title || title, service: 'radarr' });
      return { ok: true, complete: true, missing: 0, searched: 0, title: mv.title || title };
    }
    let searched = 0;
    if (rssSearchDue(st, key)) {
      const r = await arrCommand('radarr', { name: 'MoviesSearch', movieIds: [Number(id)] });
      if (r.ok) { searched = 1; rssRememberCheck(st, key, { lastSearch: Date.now(), complete: false, missing: 1, title: mv.title || title, service: 'radarr' }); }
      else return { ok: false, complete: false, missing: 1, searched: 0, title: mv.title || title, message: r.message || 'movie search failed' };
    } else rssRememberCheck(st, key, { complete: false, missing: 1, title: mv.title || title, service: 'radarr' });
    return { ok: true, complete: false, missing: 1, searched, title: mv.title || title, cooldown: !searched };
  }

  const got = await arrItem('sonarr', id);
  if (!got.ok) return { ok: false, message: 'could not re-read series from Sonarr' };
  const eps = await seriesEpisodes(id);
  if (!eps.ok) return { ok: false, message: 'could not read episodes from Sonarr' };
  const aired = airedRegularEpisodes(eps.items);
  const missing = aired.filter(e => !e.hasFile);
  const latest = aired.slice().sort((a, b) => new Date(b.airDateUtc || b.airDate || 0) - new Date(a.airDateUtc || a.airDate || 0))[0] || null;
  const prev = st.reconcile[key] || {};
  const prevMissing = Number(prev.missing) || 0;
  if (prevMissing > missing.length) {
    const arrived = prevMissing - missing.length;
    notify('pastDownloaded', '⬇ ' + (got.item.title || title),
      arrived + ' previously missing episode' + (arrived === 1 ? '' : 's') + ' now ' +
      (arrived === 1 ? 'is' : 'are') + ' downloaded and present on disk' +
      (missing.length ? '; ' + missing.length + ' aired episode' + (missing.length === 1 ? '' : 's') + ' still missing.' : '.'), 'good',
      { svc: 'sonarr', item: got.item });
  }
  if (!missing.length) {
    rssRememberCheck(st, key, { complete: true, missing: 0, title: got.item.title || title, service: 'sonarr', latestEpisodeId: latest && latest.id || null });
    return { ok: true, complete: true, missing: 0, searched: 0, aired: aired.length, title: got.item.title || title };
  }

  let searched = 0;
  if (rssSearchDue(st, key)) {
    const unmonitored = missing.filter(e => !e.monitored).map(e => e.id).filter(Boolean);
    if (unmonitored.length) {
      const mon = await episodeMonitor(unmonitored, true);
      if (!mon.ok) return { ok: false, complete: false, missing: missing.length, searched: 0, title: got.item.title || title, message: mon.message || 'could not monitor missing episodes' };
    }
    const ids = missing.map(e => Number(e.id)).filter(Boolean);
    for (let i = 0; i < ids.length; i += 100) {
      const r = await arrCommand('sonarr', { name: 'EpisodeSearch', episodeIds: ids.slice(i, i + 100) });
      if (!r.ok) return { ok: false, complete: false, missing: missing.length, searched, title: got.item.title || title, message: r.message || 'episode search failed' };
      searched += Math.min(100, ids.length - i);
    }
    rssRememberCheck(st, key, { lastSearch: Date.now(), complete: false, missing: missing.length, title: got.item.title || title, service: 'sonarr', latestEpisodeId: latest && latest.id || null });
  } else rssRememberCheck(st, key, { complete: false, missing: missing.length, title: got.item.title || title, service: 'sonarr', latestEpisodeId: latest && latest.id || null });

  return { ok: true, complete: false, missing: missing.length, searched, aired: aired.length, title: got.item.title || title, cooldown: !searched };
}

function rssStatus () {
  const st = readRss(), cfg = readConfig().rss;
  return {
    enabled: !!cfg.enabled, running: rssRunning, feeds: cfg.feeds || [],
    intervalMinutes: cfg.intervalMinutes, addMovies: cfg.addMovies, addSeries: cfg.addSeries,
    maxPerRun: cfg.maxPerRun, minYear: cfg.minYear,
    lastRun: st.lastRun || 0, seenCount: Object.keys(st.seen).length,
    log: st.log.slice(0, 60)
  };
}
/* Poll each feed, work out what's new, and add anything we don't already have.
   TV releases add the whole series (Sonarr then grabs the seasons it's monitoring). */
async function runRssCheck (manual) {
  if (rssRunning) return { skipped: true };
  const cfg = readConfig().rss;
  if (!cfg.enabled && !manual) return { skipped: true };
  if (!cfg.feeds || !cfg.feeds.length) return { skipped: true, message: 'no feeds configured' };
  rssRunning = true;
  const st = readRss();
  let added = 0, have = 0, failed = 0, newItems = 0, feedErrors = 0;
  try {
    for (const url of cfg.feeds) {
      const f = await fetchFeed(url);
      if (!f.ok) { feedErrors++; rssLog('⚠', url, 'feed error: ' + f.message); logError('rss', f.message, url); continue; }
      let handled = 0;
      for (const item of f.items) {
        const key = String(item.guid || item.title).slice(0, 300);
        const wasSeen = !!st.seen[key];
        if (!wasSeen) newItems++;
        const rel = parseRelease(item.title);
        if (!rel || !rel.title) {
          if (!wasSeen) rssLog('•', item.title, 'could not read a title from this release');
          st.seen[key] = st.seen[key] || Date.now();
          continue;
        }
        if (rel.kind === 'movie' && !cfg.addMovies) { st.seen[key] = st.seen[key] || Date.now(); continue; }
        if (rel.kind === 'series' && !cfg.addSeries) { st.seen[key] = st.seen[key] || Date.now(); continue; }
        if (rel.kind === 'movie' && cfg.minYear && rel.year && Number(rel.year) < cfg.minYear) {
          if (!wasSeen) rssLog('•', rel.title, 'older than ' + cfg.minYear);
          st.seen[key] = st.seen[key] || Date.now();
          continue;
        }
        // New feed entries are capped for add work, but already-seen entries remain
        // eligible for file reconciliation so missing media can recover later.
        if (!wasSeen && added + have >= cfg.maxPerRun) continue;
        try {
          const r = await addToArr({ type: rel.kind, title: rel.title, year: rel.year || undefined, search: true }, null, null, { quiet: true });
          const b = r.body || {};
          if (b.ok && b.added) {
            added++; handled++;
            st.seen[key] = Date.now();
            // Record RSS additions so later Radarr/Sonarr Download webhooks can identify
            // them as previously-added items.
            logAdd({ ts: Date.now(), username: 'RSS', role: 'automation', service: rel.kind === 'series' ? 'sonarr' : 'radarr', type: rel.kind, title: b.title || rel.title, year: b.year || rel.year || '', ip: 'rss' });
            notify('rss', (rel.kind === 'series' ? '📺 ' : '🎬 ') + (b.title || rel.title) + (b.year ? ' (' + b.year + ')' : ''),
              'Added automatically from an RSS feed' + (rel.kind === 'series' ? '. Sonarr will be checked through the latest aired episode.' : '.'), 'good',
              { svc: rel.kind === 'series' ? 'sonarr' : 'radarr', item: r.item || { id: b.id, title: b.title } });
            rssLog('✓', b.title || rel.title, 'added and search requested' + (rel.kind === 'series' ? ' (whole show)' : (rel.year ? ' (' + rel.year + ')' : '')), { kind: rel.kind, release: item.title });
          } else if (b.alreadyInLibrary) {
            have++;
            st.seen[key] = st.seen[key] || Date.now();
            const stateKey = (rel.kind === 'series' ? 'sonarr:' : 'radarr:') + b.id;
            const chk = await rssEnsureDownloaded(rel.kind, b.id, b.title || rel.title, st, stateKey);
            if (!chk.ok) {
              failed++;
              rssLog('⚠', b.title || rel.title, 'library item found, but disk check failed: ' + (chk.message || 'unknown error'), { kind: rel.kind });
            } else if (chk.complete) {
              if (!wasSeen) rssLog('✓', chk.title || rel.title, rel.kind === 'series' ? ('all ' + (chk.aired || 0) + ' aired episode(s) are on disk') : 'movie file found on disk', { kind: rel.kind });
            } else if (chk.searched) {
              handled++;
              rssLog('🔍', chk.title || rel.title,
                rel.kind === 'series'
                  ? (chk.missing + ' aired episode(s) missing from disk — queued ' + chk.searched + ' episode search(es) through the latest aired episode')
                  : 'movie is in Radarr but no file is on disk — queued a Radarr movie search',
                { kind: rel.kind });
            } else if (!wasSeen) {
              rssLog('•', chk.title || rel.title,
                rel.kind === 'series' ? (chk.missing + ' aired episode(s) still missing; search is in cooldown') : 'movie file still missing; search is in cooldown',
                { kind: rel.kind });
            }
          } else {
            failed++;
            if (!wasSeen) rssLog('⚠', rel.title, b.message || 'could not add', { kind: rel.kind, release: item.title });
          }
        } catch (e) {
          failed++;
          if (!wasSeen) rssLog('⚠', rel.title, e.message || 'error');
        }
      }
    }
    // keep the seen-list from growing forever (30 days)
    const cut = Date.now() - 30 * 864e5;
    for (const k of Object.keys(st.seen)) if (st.seen[k] < cut) delete st.seen[k];
    for (const k of Object.keys(st.reconcile || {})) if (Number(st.reconcile[k].lastCheck || 0) < cut) delete st.reconcile[k];
    st.lastRun = Date.now();
    rssLog('▶', '', 'checked ' + cfg.feeds.length + ' feed(s) · ' + newItems + ' new item(s) · ' + added + ' added, ' + have + ' existing item(s) checked on disk' + (handled ? ', ' + handled + ' search/add action(s)' : '') + (failed ? ', ' + failed + ' failed' : ''));
    writeRss();
  } finally { rssRunning = false; }
  return { added, have, failed, newItems, feedErrors };
}
function scheduleRss () {
  if (rssTimer) clearTimeout(rssTimer);
  const cfg = readConfig().rss;
  if (!cfg.enabled || !(cfg.feeds || []).length) return;
  const mins = Math.max(10, Number(cfg.intervalMinutes) || 30);
  rssTimer = setTimeout(async () => { await runRssCheck(false).catch(() => {}); scheduleRss(); }, mins * 60000);
  if (rssTimer.unref) rssTimer.unref();
}
netflixTitles.start();
ftpServer.start();
speedTest.start();
setTimeout(() => { try { scheduleBackups(); } catch (e) {} }, 8000).unref?.();
setTimeout(() => { const c = readConfig().rss; if (c.enabled && (c.feeds || []).length) runRssCheck(false).then(scheduleRss).catch(scheduleRss); else scheduleRss(); }, 20000).unref?.();

/* ---------- background library scanner (speeds up the Movies / Shows browsers) ---------- */
const LIBCACHE_PATH = path.join(DATA_DIR, 'library-cache.json');
let libCache = null, libScanTimer = null, libScanning = false;
function readLibCache () {
  if (libCache) return libCache;
  try { libCache = JSON.parse(fs.readFileSync(LIBCACHE_PATH, 'utf8')); } catch (e) { libCache = { radarr: null, sonarr: null }; }
  return libCache;
}
function writeLibCache () { try { fs.writeFileSync(LIBCACHE_PATH, JSON.stringify(libCache)); } catch (e) {} }
function slimPoster (images) {
  if (!Array.isArray(images)) return [];
  const p = images.find(i => i.coverType === 'poster') || images[0];
  if (!p) return [];
  return [{ coverType: 'poster', remoteUrl: p.remoteUrl || '', url: p.url || '' }];
}
// Keep only what the library browsers actually render — the raw payload is many MB.
function slimItem (it, svc) {
  if (svc === 'lidarr') {
    const st = it.statistics || {};
    return {
      id: it.id, title: it.artistName || it.name || it.title || '', sortTitle: it.sortName || it.artistName || it.name || '', year: '',
      monitored: !!it.monitored, images: slimPoster(it.images), foreignArtistId: it.foreignArtistId || it.mbId || '',
      genres: Array.isArray(it.genres) ? it.genres.slice(0, 4) : [], added: it.added || '',
      statistics: { albumCount: st.albumCount || 0, trackFileCount: st.trackFileCount || 0, trackCount: st.trackCount || 0, totalTrackCount: st.totalTrackCount || 0, sizeOnDisk: st.sizeOnDisk || 0, percentOfTracks: st.percentOfTracks || 0 }
    };
  }
  const base = {
    id: it.id, title: it.title, sortTitle: it.sortTitle || it.title, year: it.year || '',
    monitored: !!it.monitored, images: slimPoster(it.images), imdbId: it.imdbId || '',
    added: it.added || it.dateAdded || ''
  };
  if (svc === 'radarr') { base.hasFile = !!it.hasFile; base.tmdbId = it.tmdbId || null; base.sizeOnDisk = it.sizeOnDisk || 0; }
  else {
    const st = it.statistics || {};
    base.tvdbId = it.tvdbId || null;
    base.statistics = { episodeCount: st.episodeCount || 0, episodeFileCount: st.episodeFileCount || 0, sizeOnDisk: st.sizeOnDisk || 0 };
  }
  return base;
}
let libScanErr = { radarr: '', sonarr: '', lidarr: '' };
const SONARR_LIBRARY_MAX_AGE_MS = 15000;
function upsertLibCacheItem (svc, raw) {
  if (!raw || (!raw.id && !raw.title)) return false;
  const item = slimItem(raw, svc);
  const c = readLibCache();
  const cur = c[svc] && Array.isArray(c[svc].items) ? c[svc].items.slice() : [];
  const match = x => (item.id && Number(x.id) === Number(item.id)) ||
    (item.imdbId && x.imdbId && String(x.imdbId).toLowerCase() === String(item.imdbId).toLowerCase()) ||
    (svc === 'radarr' && item.tmdbId && String(x.tmdbId || '') === String(item.tmdbId)) ||
    (svc === 'sonarr' && item.tvdbId && String(x.tvdbId || '') === String(item.tvdbId)) ||
    (svc === 'lidarr' && item.foreignArtistId && String(x.foreignArtistId || '') === String(item.foreignArtistId));
  const idx = cur.findIndex(match);
  if (idx >= 0) cur[idx] = item; else cur.push(item);
  cur.sort((a, b) => String(a.sortTitle || a.title || '').localeCompare(String(b.sortTitle || b.title || '')));
  c[svc] = { items: cur, ts: Date.now(), count: cur.length };
  writeLibCache();
  return true;
}
function scheduleLibraryReconcile (svc, delayMs) {
  const t = setTimeout(() => { scanLibrary(svc).catch(() => {}); }, Math.max(250, Number(delayMs) || 1500));
  if (t.unref) t.unref();
}
async function scanLibrary (svc) {
  const cfg = readConfig()[svc];
  if (!cfg.url || !cfg.apiKey) { libScanErr[svc] = svc + ' is not configured'; return { ok: false, message: libScanErr[svc] }; }
  const res = await arrListAll(svc, ARR_META[svc].api + '/' + ARR_META[svc].list);
  if (!res.ok) {
    const probe = await arrProbe(svc);
    libScanErr[svc] = probe.message || ('Could not read ' + svc);
    logError(svc + ':scan', libScanErr[svc], 'library scan could not read the item list');
    return { ok: false, message: libScanErr[svc] };
  }
  const list = res.items;
  libScanErr[svc] = '';
  const items = withKept(svc, list, list.map(x => slimItem(x, svc)).sort((a, b) => String(a.sortTitle || '').localeCompare(String(b.sortTitle || ''))));
  const c = readLibCache();
  c[svc] = { items, ts: Date.now(), count: items.length };
  writeLibCache();
  try { realtimePush('library', { service: svc, count: items.length, reason: 'scan' }); } catch (_) {}
  return { ok: true, count: items.length };
}
async function scanAllLibraries (reason) {
  if (libScanning) return;
  libScanning = true;
  const out = {};
  for (const svc of ARR_SERVICES) {
    if (svc === 'lidarr' && !arrConfigured('lidarr')) continue;   // optional: don't log "not configured" for music
    try { out[svc] = await scanLibrary(svc); } catch (e) { out[svc] = { ok: false, message: e.message }; }
  }
  libScanning = false;
  try {
    const bits = ARR_SERVICES.filter(s => out[s] && out[s].ok).map(s => s + ':' + out[s].count);
    if (bits.length) console.log('[mediarr] library scan (' + (reason || 'scheduled') + ') → ' + bits.join(' '));
  } catch (e) {}
  return out;
}
function scheduleLibScan () {
  if (libScanTimer) clearTimeout(libScanTimer);
  const cfg = readConfig().libraryCache;
  if (!cfg.enabled) return;
  const mins = Math.max(60, Number(cfg.intervalMinutes) || 360);      // hard floor: 60 minutes
  libScanTimer = setTimeout(async () => { await scanAllLibraries('scheduled'); scheduleLibScan(); }, mins * 60000);
  if (libScanTimer.unref) libScanTimer.unref();
}
// The kept movies' ids and library entries, built once per change (40,000+ of them can't be rebuilt per request)
let _keptIds = null, _keptSlim = null;
function keptIds () {
  const v = keptMovies.version();
  if (_keptIds && _keptIds.v === v) return _keptIds;
  const o = { v, tmdb: [], imdb: [], file: [] };
  for (const m of keptMovies.list()) {
    o.tmdb.push(String(m.tmdbId));
    if (m.imdbId) { o.imdb.push(m.imdbId); if (m.movieFile) o.file.push(m.imdbId); rememberExt('movie', m.tmdbId, m.imdbId, null); }
  }
  return (_keptIds = o);
}
function keptSlim () {
  const v = keptMovies.version();
  if (_keptSlim && _keptSlim.v === v) return _keptSlim.items;
  const items = keptMovies.list().map(m => Object.assign(slimItem(keptMovies.asRadarrItem(m), 'radarr'), { id: null, kept: true, keptAt: m.keptAt }));
  _keptSlim = { v, items };
  return items;
}
// Radarr's movies plus the ones MEDIARR kept after a cleanup (marked kept, no Radarr id)
function withKept (svc, raw, items) {
  if (svc !== 'radarr') return items;
  keptMovies.sync(raw);
  const kept = keptSlim();
  if (!kept.length) return items;
  const have = new Set(items.map(x => String(x.tmdbId || '')));
  const extra = have.size ? kept.filter(m => !have.has(String(m.tmdbId))) : kept;
  const key = x => String(x.sortTitle || '').toLowerCase();
  return items.concat(extra).sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });
}
function libCacheStatus () {
  const c = readLibCache(), cfg = readConfig().libraryCache;
  const mins = Math.max(60, Number(cfg.intervalMinutes) || 360);
  const one = svc => c[svc] ? { count: c[svc].count, ts: c[svc].ts, ageMinutes: Math.round((Date.now() - c[svc].ts) / 60000) } : null;
  return { enabled: !!cfg.enabled, intervalMinutes: mins, scanning: libScanning, radarr: one('radarr'), sonarr: one('sonarr'), lidarr: one('lidarr'), errors: libScanErr };
}
// First scan shortly after boot so the browsers are fast straight away.
setTimeout(() => { const cfg = readConfig().libraryCache; if (cfg.enabled) scanAllLibraries('startup').then(scheduleLibScan); else scheduleLibScan(); }, 4000).unref?.();

/* CLI helpers so recovery works even when the app can't start or nobody can log in:
     node server.js --list-backups
     node server.js --restore                (newest backup)
     node server.js --restore <file.json>    (a specific one) */
(function handleCliBackup () {
  const args = process.argv.slice(2);
  const wantList = args.includes('--list-backups');
  const ri = args.indexOf('--restore');
  if (!wantList && ri === -1) return;
  ensureBackupDir();
  if (wantList) {
    const list = listBackups();
    if (!list.length) console.log('No backups found in ' + BACKUP_DIR);
    else {
      console.log('Backups in ' + BACKUP_DIR + ':');
      list.forEach(b => console.log('  ' + b.name + '   ' + (b.bytes / 1024).toFixed(1) + ' KB   ' + new Date(b.at).toLocaleString()));
    }
    process.exit(0);
  }
  let file = args[ri + 1] && !args[ri + 1].startsWith('--') ? args[ri + 1] : '';
  if (!file) {
    const newest = listBackups()[0];
    if (!newest) { console.error('No backups found in ' + BACKUP_DIR); process.exit(1); }
    file = path.join(BACKUP_DIR, newest.name);
  } else if (!path.isAbsolute(file) && !fs.existsSync(file)) {
    const inDir = path.join(BACKUP_DIR, file);
    if (fs.existsSync(inDir)) file = inDir;
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { console.error('Could not read ' + file + ': ' + e.message); process.exit(1); }
  const r = restoreBackup(data);
  if (!r.ok && !r.restored) { console.error('Restore failed: ' + (r.message || r.failed.join('; '))); process.exit(1); }
  console.log('Restored from ' + path.basename(file) + ': ' + r.restored.join(', '));
  if (r.failed.length) console.log('Failed: ' + r.failed.join('; '));
  if (r.safetyCopy) console.log('A copy of the previous state was saved as ' + r.safetyCopy);
  console.log('Start MEDIARR normally now.');
  process.exit(0);
})();

/* ---------- music player API (2.7) ----------
   Every signed-in user can browse and play the music library; only admins choose
   the folders, browse the server's directories and start scans. Audio and art are
   addressed by opaque ids from the scanned library, never by file path. */
const MUSIC_PREF_DEFAULTS = { keepAlbums: true, strictFolders: false, albumShuffle: true, continueAlbum: true, sync: true };
/*
 * Listening sync (2.13): each of a user's devices reports what it's playing; the others
 * can "Continue here" from the same song and second, which pauses the device it came from.
 * One state per user (the device that played last), kept in memory and in mediarr.db.
 */
const musicSyncClients = new Map();   // username → Set<{ res, device }>
const musicNow = new Map();           // username → state | null
const musicNowSaved = new Map();      // username → { at, timer }
const syncKey = u => String(u || '').toLowerCase();
function musicNowGet (username) {
  const k = syncKey(username);
  if (!musicNow.has(k)) { let s = null; try { s = store.kv.get('music.now.' + k, null); } catch (_) {} musicNow.set(k, s && typeof s === 'object' && s.device ? s : null); }
  return musicNow.get(k);
}
function musicNowSet (username, st, now) {
  const k = syncKey(username);
  musicNow.set(k, st);
  const sv = musicNowSaved.get(k) || { at: 0, timer: null };
  musicNowSaved.set(k, sv);
  const write = () => { sv.at = Date.now(); clearTimeout(sv.timer); sv.timer = null; try { if (musicNow.get(k)) store.kv.set('music.now.' + k, musicNow.get(k)); else store.kv.del('music.now.' + k); } catch (_) {} };
  if (now || Date.now() - sv.at > 15000) write();
  else if (!sv.timer) { sv.timer = setTimeout(write, 15000); if (sv.timer.unref) sv.timer.unref(); }
}
function musicNowOut (st) {
  if (!st) return null;
  return { device: st.device, name: st.name, q: st.q, i: st.i, trackId: st.q[st.i] || '', pos: st.pos, playing: st.playing, shuffle: st.shuffle, repeat: st.repeat, from: st.from, at: st.at, age: Math.max(0, Date.now() - st.at) };
}
function musicSyncSend (username, ev, exceptDevice) {
  const set = musicSyncClients.get(syncKey(username)); if (!set) return;
  const msg = 'event: sync\ndata: ' + JSON.stringify(ev) + '\n\n';
  for (const c of [...set]) { if (c.device === exceptDevice) continue; try { c.res.write(msg); } catch (_) { set.delete(c); } }
}
function musicNowForget (username) { const k = syncKey(username); musicNow.set(k, null); try { store.kv.del('music.now.' + k); } catch (_) {} }
function musicPrefs (username) {
  const p = Object.assign({}, MUSIC_PREF_DEFAULTS, store.kv.get('music.prefs.' + String(username).toLowerCase(), {}) || {});
  for (const k of Object.keys(MUSIC_PREF_DEFAULTS)) p[k] = !!p[k];
  p.mode = p.keepAlbums ? (p.strictFolders ? 'folder' : 'smart') : 'tags';
  return p;
}
const MUSIC_BROWSE_SKIP = new Set(['proc', 'sys', 'dev', 'run', 'boot', 'etc', 'bin', 'sbin', 'lib', 'lib32', 'lib64', 'libx32', 'usr', 'var', 'tmp', 'root', 'snap', 'lost+found']);
async function musicBrowse (dir) {
  const fsp = fs.promises;
  if (!dir) {
    const picks = ['/music', '/media', '/mnt', '/data', '/srv', '/storage', '/volume1', '/share', '/shares', '/home', '/downloads', '/nas'];
    const ok = [];
    for (const d of picks) { try { if ((await fsp.stat(d)).isDirectory()) ok.push(d); } catch (_) {} }
    return { path: '', parent: null, dirs: ok.map(d => ({ name: d, path: d })), audio: 0, suggestions: true };
  }
  if (!path.isAbsolute(dir)) throw new Error('Use a full path that starts with /');
  dir = path.resolve(dir);
  const ents = await fsp.readdir(dir, { withFileTypes: true });
  const dirs = []; let audio = 0;
  for (const e of ents.slice(0, 5000)) {
    if (e.name.startsWith('.')) continue;
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) { try { isDir = (await fsp.stat(path.join(dir, e.name))).isDirectory(); } catch (_) { continue; } }
    if (isDir) { if (dir === '/' && MUSIC_BROWSE_SKIP.has(e.name)) continue; dirs.push({ name: e.name, path: path.join(dir, e.name) }); }
    else if (require('./music').AUDIO_EXT.has((e.name.split('.').pop() || '').toLowerCase())) audio++;
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return { path: dir, parent: dir === '/' ? null : path.dirname(dir), dirs: dirs.slice(0, 1000), audio };
}
async function musicApi (p, u, req, res, me) {
  const q = u.searchParams;
  const prefs = musicPrefs(me.username);
  const mode = musicLib.MODES.includes(q.get('m')) ? q.get('m') : prefs.mode;
  const body = async () => { try { return JSON.parse((await readBody(req)) || '{}'); } catch (_) { return {}; } };
  const sendPlain = (code, obj) => { res.setHeader('Cache-Control', 'no-store'); return sendJSON(res, code, obj); };
  let m;
  if (p === '/api/music/status' && req.method === 'GET') {
    const st = musicLib.status();
    st.online = musicOnlineConfig();
    st.links = { enabled: musicLinksPolicy().enabled };
    st.lyrics = musicLyricsConfig();
    if (me.role === 'admin') { st.meta = musicMeta.status(); st.lyricsStats = musicLyrics.status(); }
    if (me.role !== 'admin') { delete st.folders; if (st.last) delete st.last.failedFiles; }
    return sendPlain(200, Object.assign(st, { isAdmin: me.role === 'admin', prefs, username: me.username }));
  }
  if (p === '/api/music/prefs' && req.method === 'POST') {
    const b = await body(), cur = musicPrefs(me.username), next = {};
    for (const k of Object.keys(MUSIC_PREF_DEFAULTS)) next[k] = b[k] != null ? !!b[k] : cur[k];
    store.kv.set('music.prefs.' + String(me.username).toLowerCase(), next);
    if (cur.sync && !next.sync) { musicNowForget(me.username); musicSyncSend(me.username, { type: 'off' }); }
    return sendPlain(200, musicPrefs(me.username));
  }
  // listening sync (2.13)
  if (p === '/api/music/sync' && req.method === 'GET') {
    if (!prefs.sync) return sendPlain(200, { off: true, state: null });
    return sendPlain(200, { state: musicNowOut(musicNowGet(me.username)) });
  }
  if (p === '/api/music/sync/stream' && req.method === 'GET') {
    const device = String(q.get('device') || '').toLowerCase();
    if (!/^[a-f0-9]{8,48}$/.test(device)) return sendPlain(400, { message: 'Bad device' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 4000\n\n');
    const k = syncKey(me.username);
    let set = musicSyncClients.get(k); if (!set) { set = new Set(); musicSyncClients.set(k, set); }
    for (const c of [...set]) if (c.device === device) { set.delete(c); try { c.res.end(); } catch (_) {} }   // one stream per device
    if (set.size >= 30) { const old = set.values().next().value; set.delete(old); try { old.res.end(); } catch (_) {} }
    const client = { res, device }; set.add(client);
    const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (_) {} }, 25000); if (hb.unref) hb.unref();
    const close = () => { clearInterval(hb); set.delete(client); if (!set.size && musicSyncClients.get(k) === set) musicSyncClients.delete(k); };
    req.on('close', close); res.on('close', close);
    return;
  }
  if (p === '/api/music/sync' && req.method === 'POST') {
    if (!prefs.sync) return sendPlain(200, { ok: true, off: true, accepted: false });
    const b = await body();
    const device = String(b.device || '').toLowerCase();
    if (!/^[a-f0-9]{8,48}$/.test(device)) return sendPlain(400, { message: 'Bad device' });
    const cur = musicNowGet(me.username);
    let qIds = Array.isArray(b.q) ? b.q.map(String).filter(x => /^[a-f0-9]{16}$/.test(x)).slice(0, 1000) : null;
    if (!qIds) { if (cur && cur.device === device) qIds = cur.q; else return sendPlain(409, { message: 'Send the queue too', needQueue: true }); }
    if (!qIds.length) return sendPlain(200, { ok: true, accepted: false });
    const takeover = !!b.takeover, playing = !!b.playing;
    // a device that isn't playing can't push aside one that is (until that one goes quiet)
    const accept = takeover || !cur || cur.device === device || playing || !cur.playing || Date.now() - cur.at > 90000;
    if (!accept) return sendPlain(200, { ok: true, accepted: false, state: musicNowOut(cur) });
    const i = Math.max(0, Math.min(qIds.length - 1, Math.floor(Number(b.i) || 0)));
    const st = {
      device, name: String(b.name || 'Another device').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'Another device',
      q: qIds, i, pos: Math.max(0, Math.min(86400, Number(b.pos) || 0)), playing,
      shuffle: !!b.shuffle, repeat: ['off', 'all', 'one'].includes(b.repeat) ? b.repeat : 'off', from: String(b.from || '').slice(0, 120), at: Date.now()
    };
    const prevOwner = cur && cur.device !== device ? cur.device : '';
    const big = !cur || prevOwner || takeover || cur.playing !== st.playing || (cur.q[cur.i] !== st.q[st.i]);
    musicNowSet(me.username, st, big);
    musicSyncSend(me.username, { type: 'now', state: musicNowOut(st) }, device);
    if (takeover && prevOwner) musicSyncSend(me.username, { type: 'takeover', from: prevOwner, by: { device, name: st.name } }, device);
    return sendPlain(200, { ok: true, accepted: true });
  }
  if (p === '/api/music/library' && req.method === 'GET') {
    const etag = '"music-' + musicLib.gen + '-' + mode + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'private, no-cache' }); return res.end(); }
    const out = musicLib.libraryPayload(mode);
    return sendBody(res, 200, { 'Content-Type': 'application/json', ETag: etag, 'Cache-Control': 'private, no-cache' }, Buffer.from(JSON.stringify(out)));
  }
  if (p === '/api/music/home' && req.method === 'GET') return sendPlain(200, musicLib.home(mode, me.username));
  if ((m = p.match(/^\/api\/music\/album\/([a-f0-9]{16})$/)) && req.method === 'GET') {
    const r = musicLib.album(mode, m[1], me.username); if (!r) return sendPlain(404, { message: 'Album not found. The library may have been rescanned.' });
    if (me.role !== 'admin') delete r.folder;
    return sendPlain(200, r);
  }
  if ((m = p.match(/^\/api\/music\/artist\/([a-f0-9]{12})$/)) && req.method === 'GET') {
    const r = musicLib.artist(mode, m[1], me.username); return r ? sendPlain(200, r) : sendPlain(404, { message: 'Artist not found' });
  }
  if ((m = p.match(/^\/api\/music\/genre\/([a-f0-9]{10})$/)) && req.method === 'GET') {
    const r = musicLib.genre(mode, m[1]); return r ? sendPlain(200, r) : sendPlain(404, { message: 'Genre not found' });
  }
  if (p === '/api/music/songs' && req.method === 'GET') return sendPlain(200, musicLib.songs(mode, { sort: q.get('sort'), dir: q.get('dir'), offset: q.get('offset'), limit: q.get('limit'), q: q.get('q') }, me.username));
  if (p === '/api/music/search' && req.method === 'GET') return sendPlain(200, musicLib.search(mode, String(q.get('q') || '').slice(0, 200), me.username));
  if (p === '/api/music/shuffle' && req.method === 'GET') return sendPlain(200, musicLib.shuffle(mode, { by: q.get('by'), scope: q.get('scope'), limit: q.get('limit') }, me.username));
  if (p === '/api/music/tracks' && req.method === 'POST') { const b = await body(); return sendPlain(200, { tracks: musicLib.tracksByIds(mode, Array.isArray(b.ids) ? b.ids : [], me.username) }); }
  if ((m = p.match(/^\/api\/music\/smart\/([a-z-]+)$/)) && req.method === 'GET') {
    const r = musicLib.smartList(mode, m[1], me.username); return r ? sendPlain(200, r) : sendPlain(404, { message: 'Unknown list' });
  }
  if (p === '/api/music/played' && req.method === 'POST') {
    const b = await body();
    if (!musicLib.trackExists(b.id)) return sendPlain(404, { message: 'Track not found' });
    store.music.played(me.username, String(b.id), Date.now());
    return sendPlain(200, { ok: true });
  }
  if ((m = p.match(/^\/api\/music\/stream\/([a-f0-9]{16})$/)) && (req.method === 'GET' || req.method === 'HEAD')) {
    const t = musicLib.getTrack(m[1]);
    if (t) { keepSessionAlive(req, res, 'music'); markMediaActivity(me, 'music', [t.artist, t.title].filter(Boolean).join(' — ')); }
    return musicLib.stream(req, res, m[1], q);
  }
  if ((m = p.match(/^\/api\/music\/art\/([a-f0-9]{20})$/)) && (req.method === 'GET' || req.method === 'HEAD')) return musicLib.sendArt(req, res, m[1], q.get('s'));
  // lyrics (2.12): everyone can read them; admins can pick, edit, retime or hide them
  if (p === '/api/music/lyrics/clear' && req.method === 'POST') {
    if (me.role !== 'admin') return sendPlain(403, { message: 'Admin only' });
    musicLyrics.clearOnline(); return sendPlain(200, { ok: true, stats: musicLyrics.status() });
  }
  if ((m = p.match(/^\/api\/music\/lyrics\/([a-f0-9]{16})(\/search)?$/))) {
    const t = musicLib.getTrack(m[1]);
    if (!t || !t.ok) return sendPlain(404, { message: 'That song isn’t in the music library any more.' });
    const isAdmin = me.role === 'admin';
    const out = async force => Object.assign(await musicLyrics.get(t, force), { id: t.id, canEdit: isAdmin });
    if (!m[2] && req.method === 'GET') return sendPlain(200, await out(false));
    if (!isAdmin) return sendPlain(403, { message: 'Only admins can change lyrics.' });
    try {
      if (m[2] && req.method === 'GET') return sendPlain(200, await musicLyrics.search(t, String(q.get('q') || '').trim()));
      if (!m[2] && req.method === 'POST') {
        const b = await body();
        const a = String(b.action || '');
        if (a === 'choose') await musicLyrics.choose(t, b.id);
        else if (a === 'text') musicLyrics.setText(t, b.text);
        else if (a === 'shift') musicLyrics.setShift(t, b.shift);
        else if (a === 'hide' || a === 'show') musicLyrics.setHidden(t, a === 'hide');
        else if (a === 'reset') musicLyrics.reset(t);
        else if (a === 'refresh') { musicLyrics.refresh(t); return sendPlain(200, await out(true)); }
        else return sendPlain(400, { message: 'Unknown action' });
        return sendPlain(200, await out(false));
      }
    } catch (e) { return sendPlain(e.code === 400 ? 400 : e.code === 404 ? 404 : 502, { message: e.message }); }
    return sendPlain(405, { message: 'Method not allowed' });
  }
  // playlists
  if (p === '/api/music/playlists' && req.method === 'GET') return sendPlain(200, { playlists: store.music.playlists(me.username) });
  if (p === '/api/music/playlists' && req.method === 'POST') {
    const b = await body(); const name = String(b.name || '').trim().slice(0, 120);
    if (!name) return sendPlain(400, { message: 'Give the playlist a name' });
    if (store.music.playlists(me.username).length >= 500) return sendPlain(400, { message: 'You have reached 500 playlists' });
    const items = (Array.isArray(b.items) ? b.items : []).map(String).filter(id => musicLib.trackExists(id));
    const id = store.music.createPlaylist(me.username, name, items);
    return sendPlain(200, { ok: true, id, playlist: store.music.playlist(me.username, id) });
  }
  if ((m = p.match(/^\/api\/music\/playlists\/([a-f0-9]{16})$/))) {
    const pl = store.music.playlist(me.username, m[1]);
    if (!pl) return sendPlain(404, { message: 'Playlist not found' });
    if (req.method === 'GET') return sendPlain(200, Object.assign({}, pl, { tracks: musicLib.tracksByIds(mode, pl.items, me.username) }));
    if (req.method === 'DELETE') { store.music.deletePlaylist(me.username, m[1]); return sendPlain(200, { ok: true }); }
    if (req.method === 'POST') {
      const b = await body();
      if (b.name != null) { const n = String(b.name).trim().slice(0, 120); if (!n) return sendPlain(400, { message: 'Give the playlist a name' }); store.music.renamePlaylist(me.username, m[1], n); }
      let items = null;
      if (Array.isArray(b.items)) items = b.items.map(String);
      if (Array.isArray(b.add)) items = pl.items.concat(b.add.map(String).filter(id => musicLib.trackExists(id)));
      if (items) { if (items.length > 10000) return sendPlain(400, { message: 'Playlists can hold up to 10,000 songs' }); store.music.setPlaylistItems(me.username, m[1], items); }
      const next = store.music.playlist(me.username, m[1]);
      return sendPlain(200, { ok: true, playlist: Object.assign({}, next, { n: next.items.length }) });
    }
  }
  // admin
  if (p === '/api/music/scan' && req.method === 'POST') {
    const b = await body();
    if (!normalizeMusicFolders(readConfig().music.folders).length) return sendPlain(400, { message: 'Add a music folder first' });
    if (musicLib.isScanning()) return sendPlain(200, { ok: true, running: true, message: 'A scan is already running' });
    musicLib.scan({ full: !!b.full, reason: b.full ? 'full rescan' : 'manual' }).catch(() => {});
    return sendPlain(200, { ok: true, started: true });
  }
  // direct link keys: everyone manages their own; admins can see and revoke all
  if (p === '/api/music/keys' && req.method === 'GET') {
    const policy = musicLinksPolicy();
    const out = { policy, keys: store.musicKeys.forUser(me.username).map(k => musicKeyOut(k, true)) };
    if (me.role === 'admin' && q.get('all') === '1') out.all = store.musicKeys.all().map(k => musicKeyOut(k, false));
    return sendPlain(200, out);
  }
  if (p === '/api/music/keys' && req.method === 'POST') {
    const policy = musicLinksPolicy();
    if (!policy.enabled) return sendPlain(400, { message: 'Direct links are turned off. An admin can turn them on in Music settings.' });
    const b = await body();
    if (store.musicKeys.forUser(me.username).length >= 20) return sendPlain(400, { message: 'You have 20 link keys already. Revoke one first.' });
    const e = linkExpiryFor(b.hours == null ? policy.defaultDays * 24 : b.hours, policy);
    if (e.error) return sendPlain(400, { message: e.error });
    const k = { id: crypto.randomBytes(8).toString('hex'), username: me.username, label: String(b.label || 'Direct links').trim().slice(0, 80) || 'Direct links', key: 'ml_' + crypto.randomBytes(24).toString('hex'), created: Date.now(), expires: e.expires };
    store.musicKeys.create(k);
    return sendPlain(200, { ok: true, key: musicKeyOut(store.musicKeys.byId(k.id), true) });
  }
  if ((m = p.match(/^\/api\/music\/keys\/([a-f0-9]{16})$/))) {
    const k = store.musicKeys.byId(m[1]);
    const mine = k && String(k.username).toLowerCase() === String(me.username).toLowerCase();
    if (!k || (!mine && me.role !== 'admin')) return sendPlain(404, { message: 'Key not found' });
    if (req.method === 'DELETE') { store.musicKeys.remove(k.id); return sendPlain(200, { ok: true }); }
    if (req.method === 'POST') {
      if (!mine) return sendPlain(403, { message: 'Only the key’s owner can change it. You can revoke it.' });
      const b = await body(), f = {};
      if (b.label != null) f.label = String(b.label).trim().slice(0, 80) || k.label;
      if (b.hours != null) { const e = linkExpiryFor(b.hours, musicLinksPolicy()); if (e.error) return sendPlain(400, { message: e.error }); f.expires = e.expires; }
      store.musicKeys.update(k.id, f);
      return sendPlain(200, { ok: true, key: musicKeyOut(store.musicKeys.byId(k.id), true) });
    }
  }
  // online metadata (admin)
  if (p.startsWith('/api/music/meta/') && me.role !== 'admin') return sendPlain(403, { message: 'Admin only' });
  if (p === '/api/music/meta/run' && req.method === 'POST') {
    const b = await body();
    if (!musicOnlineConfig().enabled) return sendPlain(400, { message: 'Turn on online album info first' });
    const n = musicLib.queueMeta(b.mode === 'all' ? 'all' : 'retry');
    return sendPlain(200, { ok: true, queued: n, meta: musicMeta.status() });
  }
  if (p === '/api/music/meta/clear' && req.method === 'POST') { await musicMeta.clearAll(); return sendPlain(200, { ok: true, meta: musicMeta.status() }); }
  if (p === '/api/music/meta/albums' && req.method === 'GET') {
    const f = String(q.get('filter') || 'all');
    return sendPlain(200, Object.assign(musicLib.matchList(mode, ['all', 'matched', 'manual', 'unmatched', 'skipped', 'pending'].includes(f) ? f : 'all'), { online: musicOnlineConfig(), meta: musicMeta.status() }));
  }
  if (p === '/api/music/meta/search' && req.method === 'GET') {
    if (!musicOnlineConfig().enabled) return sendPlain(400, { message: 'Turn on online album info in Music settings first' });
    const r = q.get('kind') === 'artist' ? await musicMeta.searchArtists(String(q.get('name') || '').slice(0, 200))
      : await musicMeta.searchAlbums(String(q.get('title') || '').slice(0, 200), String(q.get('artist') || '').slice(0, 200));
    // candidate pictures load through MEDIARR, never straight from the services
    for (const x of r.results) x.thumb = x.thumb ? '/api/music/meta/thumb?u=' + encodeURIComponent(x.thumb) : '';
    return sendPlain(200, r);
  }
  if (p === '/api/music/meta/thumb' && req.method === 'GET') {
    let t = null; try { t = await musicMeta.thumb(String(q.get('u') || '')); } catch (_) {}
    if (!t) { res.writeHead(404, { 'Cache-Control': 'private, max-age=600' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': t.type, 'Content-Length': t.body.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    return res.end(t.body);
  }
  if ((m = p.match(/^\/api\/music\/meta\/(album|artist)\/([a-f0-9]{12,16})$/)) && req.method === 'POST') {
    const b = await body();
    const job = m[1] === 'album' ? musicLib.albumMetaJob(mode, m[2]) : musicLib.artistMetaJob(mode, m[2]);
    if (!job) return sendPlain(404, { message: m[1] === 'album' ? 'Album not found' : 'Artist not found' });
    if (b.action === 'match') {
      if (!musicOnlineConfig().enabled) return sendPlain(400, { message: 'Turn on online album info in Music settings first' });
      try {
        const rec = job.kind === 'artist' ? await musicMeta.applyArtistMatch(job, String(b.id || '')) : await musicMeta.applyAlbumMatch(job, String(b.source || ''), String(b.id || ''), !!b.useArt);
        return sendPlain(200, { ok: true, message: 'Matched to ' + (rec.data.title || rec.data.name || 'the chosen ' + job.kind) + (rec.data.artist ? ' by ' + rec.data.artist : '') });
      } catch (e) { return sendPlain(e.busy ? 503 : 502, { message: e.message }); }
    }
    if (b.action === 'skip' || b.action === 'unskip') {
      musicMeta.setSkip(job.key, job.name, job.kind, b.action === 'skip');
      if (b.action === 'unskip' && musicOnlineConfig().enabled) musicMeta.refreshNow(job).catch(() => {});
      return sendPlain(200, { ok: true });
    }
    if (!musicOnlineConfig().enabled) return sendPlain(400, { message: 'Turn on online album info in Music settings first' });
    try {
      const cur = musicMeta.get(job.key);
      if (cur && cur.status === 'ok' && cur.data && cur.data.manual) {   // refresh a hand-picked match from the same album/artist
        const rec = job.kind === 'artist' ? await musicMeta.applyArtistMatch(job, String(cur.data.deezerId || ''))
          : await musicMeta.applyAlbumMatch(job, cur.source, String(cur.source === 'deezer' ? cur.data.deezerId : cur.data.mbid), !!cur.data.useArt);
        return sendPlain(200, { ok: true, status: rec.status, source: rec.source, art: !!rec.art, message: 'Refreshed from ' + (rec.source === 'deezer' ? 'Deezer' : 'MusicBrainz') });
      }
      const rec = await musicMeta.refreshNow(Object.assign({}, job, { haveArt: musicOnlineConfig().preferOnlineArt ? false : job.haveArt }));
      return sendPlain(200, { ok: true, status: rec.status, source: rec.source, art: !!rec.art, message: rec.status === 'ok' ? 'Found on ' + (rec.source === 'deezer' ? 'Deezer' : 'MusicBrainz') : rec.status === 'error' ? 'Couldn’t reach the music services: ' + (musicMeta.status().lastError || 'no answer') : 'No match found online' });
    } catch (e) { return sendPlain(502, { message: e.message }); }
  }
  if (p === '/api/music/browse' && req.method === 'GET') {
    try { return sendPlain(200, await musicBrowse(String(q.get('path') || '').trim())); }
    catch (e) { return sendPlain(400, { message: e.code === 'ENOENT' ? 'That folder doesn’t exist on the server' : e.code === 'EACCES' ? 'MEDIARR doesn’t have permission to open that folder' : e.message }); }
  }
  return sendPlain(404, { message: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  try {
    // static (login screen is part of the SPA; the APIs below are protected)
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      const ua = (req.headers['user-agent'] || '').toLowerCase();
      const isMobileUA = /android|iphone|ipod|iemobile|blackberry|opera mini|mobile/.test(ua);
      const forceDesktop = /[?&]d=1\b/.test(req.url || '');
      // Installed PWA launches use ?pwa=1 from the manifest start_url. Keep the
      // full desktop UI even when the installed app is running on a phone.
      const pwaDesktop = /[?&]pwa=1(?:&|$)/.test(req.url || '');
      if (isMobileUA && !forceDesktop && !pwaDesktop) { const pm = /[?&]party=([A-Za-z0-9]{6})\b/.exec(req.url || ''); res.writeHead(302, { Location: '/m' + (pm ? '?party=' + pm[1] : '') }); return res.end(); }   // keep a Watch Together invite
      return serveStatic(res, 'index.html');
    }
    if (req.method === 'GET' && (p === '/m' || p === '/m/' || p === '/mobile' || p === '/mobile.html')) return serveStatic(res, 'mobile.html');
    if (req.method === 'GET' && (p === '/music' || p === '/music/' || p === '/music.html')) return serveStatic(res, 'music.html');
    if (req.method === 'GET' && (p === '/manifest.webmanifest' || p === '/sw.js' || p === '/icons/mediarr-icon.svg' || p === '/icons/mediarr-icon-192.png' || p === '/icons/mediarr-icon-512.png')) return serveStatic(res, p.slice(1));
    if (req.method === 'GET' && p === '/bootstrap.min.css') return serveVendor(res, 'bootstrap.min.css', 'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css');
    if (req.method === 'GET' && p === '/bootstrap.bundle.min.js') return serveVendor(res, 'bootstrap.bundle.min.js', 'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js');
    if (req.method === 'GET' && p === '/hls.min.js') return serveVendor(res, 'hls.min.js', 'https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js');

    // Cast receivers cannot use the browser's MEDIARR session cookie. These URLs carry a high-entropy,
    // short-lived bearer token and expose only the one media item/HLS session selected by the signed-in user.
    { const cm = p.match(/^\/api\/cast\/media\/([a-f0-9]{48})$/i);
      if (cm && (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS')) {
        if (req.method === 'OPTIONS') { castCors(req, res); res.writeHead(204); return res.end(); }
        return castOpenMedia(cm[1], req, res);
      }
    }
    { const ch = p.match(/^\/api\/cast\/hls\/([a-f0-9]{48})\/([A-Za-z0-9_.-]+)$/i);
      if (ch && (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS')) {
        if (req.method === 'OPTIONS') { castCors(req, res); res.writeHead(204); return res.end(); }
        return castOpenHls(ch[1], ch[2], req, res);
      }
    }

    // ---- auth (open) ----
    if (p === '/api/setup-needed' && req.method === 'GET') {
      return sendJSON(res, 200, { needed: readUsers().users.length === 0, loginTheme: (readConfig().ui || {}).loginTheme || 'tron' });
    }
    if (p === '/api/setup' && req.method === 'POST') {
      const data = readUsers();
      if (data.users.length) return sendJSON(res, 403, { message: 'Setup already complete' });
      const { username, password } = JSON.parse(await readBody(req) || '{}');
      if (!username || !password) return sendJSON(res, 400, { message: 'Username and password required' });
      const { salt, hash } = (await hashPassword(password));
      const u = { username: String(username).trim(), role: 'admin', dailyLimit: 0, salt, hash, approved: true, registrationMethod: 'setup', createdAt: Date.now(), approvedAt: Date.now() };
      data.users.push(u); writeUsers(data);
      createSession(req, res, u.username);
      return sendJSON(res, 200, publicUser(u, true));
    }
    if (p === '/api/captcha' && req.method === 'GET') {
      if (!readUsers().users.length) return sendJSON(res, 409, { message: 'The administrator must finish first-run setup first.' });
      const ip=clientIp(req), wait=captchaWait(ip);
      if (wait) { res.setHeader('Retry-After', String(wait)); return sendJSON(res, 429, { message: 'Too many CAPTCHA requests. Try again shortly.' }); }
      res.setHeader('Cache-Control','no-store');
      return sendJSON(res, 200, createCaptcha(ip));
    }
    if (p === '/api/register' && req.method === 'POST') {
      const data = readUsers();
      if (!data.users.length) return sendJSON(res, 409, { message: 'The administrator must finish first-run setup before registrations can be accepted.' });
      const ip = clientIp(req), wait = registrationWait(ip);
      if (wait) { res.setHeader('Retry-After', String(wait)); return sendJSON(res, 429, { message: 'Too many registrations from this address. Try again later.' }); }
      let body = {}; try { body = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
      if (!verifyCaptcha(ip, body.captchaId, body.captchaAnswer)) return sendJSON(res, 400, { captcha: true, message: 'CAPTCHA was incorrect or expired. Please complete a new challenge.' });
      const username = registrationUsername(body.username), password = String(body.password || '');
      if (!username) return sendJSON(res, 400, { message: 'Username must be 3–40 characters using only letters, numbers, dots, dashes, or underscores.' });
      if (password.length < 4 || password.length > 256) return sendJSON(res, 400, { message: 'Password must be 4–256 characters.' });
      if (data.users.some(x => String(x.username || '').toLowerCase() === username.toLowerCase())) return sendJSON(res, 409, { message: 'That username already exists.' });
      const { salt, hash } = (await hashPassword(password)), now = Date.now();
      const account = { username, role: 'user', dailyLimit: 10, salt, hash, approved: false, registrationMethod: 'password', requestedAt: now, createdAt: now };
      data.users.push(account); writeUsers(data); registrationRecord(ip); announceRegistration(account);
      return sendJSON(res, 202, { pending: true, username, message: 'Registration submitted. An administrator must approve your account before you can sign in.' });
    }
    if (p === '/api/auth/plex/pin' && req.method === 'POST') {
      if (!readUsers().users.length) return sendJSON(res, 409, { message: 'The administrator must finish first-run setup first.' });
      const ip = clientIp(req), wait = plexAuthWait(ip);
      if (wait) { res.setHeader('Retry-After', String(wait)); return sendJSON(res, 429, { message: 'Too many Plex sign-in attempts. Try again shortly.' }); }
      let body={}; try { body=JSON.parse((await readBody(req))||'{}'); } catch (_) {}
      const purpose=body.purpose==='register'?'register':'login';
      let captchaVerified=false;
      if (purpose==='register') {
        captchaVerified=verifyCaptcha(ip,body.captchaId,body.captchaAnswer);
        if (!captchaVerified) return sendJSON(res,400,{ captcha:true, message:'CAPTCHA was incorrect or expired. Please complete a new challenge.' });
      }
      const clientId = ensurePlexClientId();
      try {
        const up = await upstream('https://plex.tv/api/v2/pins?strong=true', { method: 'POST', headers: Object.assign({ 'Content-Length': '0' }, plexHeaders(clientId)) });
        if (up.status < 200 || up.status >= 300) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + up.status });
        const j = JSON.parse(up.body.toString('utf8')), nonce = crypto.randomBytes(24).toString('hex');
        prunePublicPlexPins(); plexAuthRecord(ip);
        publicPlexPins.set(String(j.id), { nonce, createdAt: Date.now(), purpose, captchaVerified });
        const authUrl = 'https://app.plex.tv/auth#?clientID=' + encodeURIComponent(clientId) + '&code=' + encodeURIComponent(j.code) + '&context%5Bdevice%5D%5Bproduct%5D=MEDIARR';
        return sendJSON(res, 200, { id: j.id, code: j.code, nonce, authUrl });
      } catch (e) { return sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message }); }
    }
    if (p === '/api/auth/plex/check' && req.method === 'GET') {
      const id = String(u.searchParams.get('id') || '').replace(/[^0-9]/g, ''), nonce = String(u.searchParams.get('nonce') || '');
      prunePublicPlexPins();
      const pendingPin = publicPlexPins.get(id);
      if (!id || !/^[a-f0-9]{48}$/i.test(nonce) || !pendingPin || !crypto.timingSafeEqual(Buffer.from(nonce, 'utf8'), Buffer.from(String(pendingPin.nonce), 'utf8')))
        return sendJSON(res, 400, { message: 'That Plex sign-in request is no longer valid. Start again.' });
      const pin = await plexJson('https://plex.tv/api/v2/pins/' + id, '');
      if (!pin.ok) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + pin.status });
      const token = pin.data && pin.data.authToken;
      if (!token) return sendJSON(res, 200, { authorized: false });
      const acct = await plexJson('https://plex.tv/api/v2/user', token);
      if (!acct.ok) { publicPlexPins.delete(id); return sendJSON(res, 502, { message: 'Plex account lookup failed.' }); }
      const info = acct.data || {}, plexId = info.id != null ? String(info.id) : '';
      if (!plexId) { publicPlexPins.delete(id); return sendJSON(res, 502, { message: 'Plex did not return an account identifier.' }); }
      publicPlexPins.delete(id);
      const matches = await resolvePlexAccountMatch(plexId);
      if (matches.length > 1) return sendJSON(res, 409, { message: 'This Plex account is linked to more than one MEDIARR user. Sign in with username/password or ask an administrator to resolve the duplicate.' });
      if (matches.length === 1) {
        const data = readUsers(), account = data.users.find(x => x === matches[0] || String(x.username).toLowerCase() === String(matches[0].username).toLowerCase());
        account.plex = { token, rootToken: token, username: info.username || info.title || '', id: info.id, accountId: info.id, at: Date.now() };
        writeUsers(data);
        if (!userApproved(account)) return sendJSON(res, 202, { authorized: true, pending: true, username: account.username, message: 'Your MEDIARR registration is still waiting for administrator approval.' });
        createSession(req, res, account.username);
        return sendJSON(res, 200, { authorized: true, pending: false, user: publicUser(account, true) });
      }
      if (!pendingPin.captchaVerified || pendingPin.purpose !== 'register') return sendJSON(res, 403, { message: 'No MEDIARR account is linked to this Plex account. Use Request access and complete the CAPTCHA to register.' });
      const ip = clientIp(req), wait = registrationWait(ip);
      if (wait) { res.setHeader('Retry-After', String(wait)); return sendJSON(res, 429, { message: 'Too many registrations from this address. Try again later.' }); }
      const data = readUsers(), now = Date.now(), username = uniquePlexUsername(info);
      const account = {
        username, role: 'user', dailyLimit: 10, approved: false, registrationMethod: 'plex',
        requestedAt: now, createdAt: now,
        plex: { token, rootToken: token, username: info.username || info.title || '', id: info.id, accountId: info.id, at: now }
      };
      data.users.push(account); writeUsers(data); registrationRecord(ip); announceRegistration(account);
      return sendJSON(res, 202, { authorized: true, pending: true, username, message: 'Plex registration submitted. An administrator must approve your account before you can sign in.' });
    }
    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      let username = '', password = '';
      try { ({ username, password } = JSON.parse(await readBody(req) || '{}')); } catch (e) {}
      const wait = loginBlocked(ip, username);
      if (wait) {
        logError('login', 'locked out after repeated failures', 'ip=' + ip + ' user=' + String(username || '?').slice(0, 40));
        notify('login', '🔒 Login lockout', 'Repeated failed logins for "' + String(username || '?').slice(0, 40) + '" from ' + ip, 'bad');
        res.setHeader('Retry-After', String(wait));
        return sendJSON(res, 429, { message: 'Too many failed attempts. Try again in ' + (wait >= 60 ? Math.ceil(wait / 60) + ' minute' + (wait >= 120 ? 's' : '') : wait + ' seconds') + '.' });
      }
      const u = findUser(username);
      if (!(await verifyPassword(password, u && u.salt, u && u.hash))) {
        const locked = loginFailed(ip, username);
        logError('login', 'failed login', 'ip=' + ip + ' user=' + String(username || '?').slice(0, 40) + (locked ? ' — locked for ' + locked + 's' : ''));
        return sendJSON(res, 401, { message: locked
          ? 'Too many failed attempts. Locked for ' + (locked >= 60 ? Math.ceil(locked / 60) + ' minute' + (locked >= 120 ? 's' : '') : locked + ' seconds') + '.'
          : 'Invalid username or password' });
      }
      loginSucceeded(ip, username);
      if (!userApproved(u)) return sendJSON(res, 403, { pending: true, message: 'Your registration is waiting for administrator approval.' });
      createSession(req, res, u.username);
      return sendJSON(res, 200, publicUser(u, true));
    }
    if (p === '/api/version' && req.method === 'GET') return sendJSON(res, 200, { app: 'MEDIARR', version: APP_VERSION });
    if (p === '/api/logout' && req.method === 'POST') { clearSession(req, res); return sendJSON(res, 200, { ok: true }); }
    if (p === '/api/me' && req.method === 'GET') {
      const u = currentUser(req);
      if (!u) return sendJSON(res, 401, { message: 'Not logged in' });
      return sendJSON(res, 200, publicUser(u, true));
    }

    // Radarr/Sonarr Connect webhooks authenticate with their own generated token.
    if (p.startsWith('/music/d/') && (req.method === 'GET' || req.method === 'HEAD')) return musicDirect(req, res, u);
    if (p.startsWith('/video/d/') && ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return videoLinks.direct(req, res, u);
    if (p === '/api/webhooks/radarr' && req.method === 'POST') return handleArrWebhook('radarr', req, res, u);
    if (p === '/api/webhooks/sonarr' && req.method === 'POST') return handleArrWebhook('sonarr', req, res, u);
    if (p === '/api/webhooks/lidarr' && req.method === 'POST') return handleArrWebhook('lidarr', req, res, u);
    // Spotify sends the browser back here after sign-in. The one-time state identifies the
    // MEDIARR user, so this works even when it opens on another address (e.g. 127.0.0.1).
    if (p === '/api/spotify/callback' && req.method === 'GET') return spotifyCallback(req, u, res);

    // ---- everything else under /api requires a session ----
    if (p.startsWith('/api/v1/')) {
      const key = apiKeyFromReq(req, u);
      if (!key) return sendJSON(res, 401, { error: 'Missing API key. Send it as an X-API-Key header or ?api_key=' });
      const who = findUserByApiKey(key);
      if (!who) return sendJSON(res, 401, { error: 'Invalid API key' });
      return apiV1(p.slice('/api/v1'.length), req, res, u, who);
    }
    if (p.startsWith('/api/')) {
      const me = currentUser(req);
      if (!me) return sendJSON(res, 401, { message: 'Not logged in' });
      // Enforce admin-only actions here, server-side, not just by hiding them in the UI.
      const adminOnly = (p === '/api/config' && req.method === 'POST') || p.startsWith('/api/admin/') || p.startsWith('/api/releases') || (p === '/api/plex/scan' && req.method === 'POST') ||
        ADMIN_ONLY_ROUTES.has(req.method + ' ' + p);
      if (adminOnly && me.role !== 'admin') return sendJSON(res, 403, { message: 'Admin only' });

      // ---- music player (2.7) ----
      if (p.startsWith('/api/music/')) return musicApi(p, u, req, res, me);

      // ---- realtime dashboard + setup wizard (admin) ----
      if (p === '/api/admin/realtime/stream' && req.method === 'GET') return openRealtimeStream(req, res, me);
      if (p === '/api/admin/realtime/status' && req.method === 'GET') {
        return sendJSON(res, 200, Object.assign(realtimeSnapshot(), { webhooks: webhookInfo(req), setupNeeded: setupWizardNeeded() }));
      }
      if (p === '/api/admin/setup/status' && req.method === 'GET') {
        const cfg = readConfig();
        return sendJSON(res, 200, {
          needed: setupWizardNeeded(),
          complete: !!(cfg.realtime && cfg.realtime.setupComplete),
          configured: {
            radarr: !!(cfg.radarr.url && cfg.radarr.apiKey),
            sonarr: !!(cfg.sonarr.url && cfg.sonarr.apiKey),
            lidarr: !!(cfg.lidarr.url && cfg.lidarr.apiKey),
            tmdb: !!cfg.tmdb.apiKey
          },
          config: sanitize(cfg),
          webhooks: webhookInfo(req)
        });
      }
      if (p === '/api/admin/setup/skip' && req.method === 'POST') {
        const cfg = readConfig();
        cfg.realtime = Object.assign({}, DEFAULT_CONFIG.realtime, cfg.realtime || {}, { setupComplete: true });
        if (!cfg.realtime.webhookToken) cfg.realtime.webhookToken = ensureWebhookToken();
        writeConfig(cfg);
        realtimePush('setup.completed', { user: me.username, skipped: true });
        return sendJSON(res, 200, { ok: true, webhooks: webhookInfo(req) });
      }
      if (p === '/api/admin/setup/complete' && req.method === 'POST') {
        let body = {}; try { body = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        const cfg = readConfig();
        for (const svc of ['radarr','sonarr']) {
          const v = body[svc] || {};
          if (v.url != null) cfg[svc].url = normUrl(v.url);
          if (v.apiKey) cfg[svc].apiKey = String(v.apiKey).trim();
          if (v.qualityProfileId != null && String(v.qualityProfileId).trim() !== '') cfg[svc].qualityProfileId = v.qualityProfileId;
          if (v.rootFolderPath != null && String(v.rootFolderPath).trim() !== '') cfg[svc].rootFolderPath = String(v.rootFolderPath);
        }
        if (body.lidarr) {
          const v = body.lidarr; cfg.lidarr = Object.assign({}, DEFAULT_CONFIG.lidarr, cfg.lidarr || {});
          if (v.url != null) cfg.lidarr.url = normUrl(v.url);
          if (v.apiKey) cfg.lidarr.apiKey = String(v.apiKey).trim();
          for (const k of ['qualityProfileId', 'metadataProfileId', 'rootFolderPath']) if (v[k] != null && String(v[k]).trim() !== '') cfg.lidarr[k] = v[k];
        }
        if (body.tmdb && body.tmdb.apiKey) cfg.tmdb.apiKey = String(body.tmdb.apiKey).trim();
        cfg.realtime = Object.assign({}, DEFAULT_CONFIG.realtime, cfg.realtime || {}, { setupComplete: true });
        if (!cfg.realtime.webhookToken) cfg.realtime.webhookToken = crypto.randomBytes(18).toString('hex');
        writeConfig(cfg);
        invalidateLive('radarr'); invalidateLive('sonarr'); invalidateLive('lidarr');
        setTimeout(() => scanAllLibraries('setup-wizard').catch(() => {}), 100);
        realtimePush('setup.completed', { user: me.username, skipped: false });
        return sendJSON(res, 200, { ok: true, config: sanitize(cfg), webhooks: webhookInfo(req) });
      }

      // ---- Plex: trigger a library scan (admin) ----
      if (p === '/api/plex/scan' && req.method === 'POST') return plexScan(res);

      if (p === '/api/lookup' && req.method === 'GET') {
        const svc = u.searchParams.get('svc') === 'sonarr' ? 'sonarr' : 'radarr';
        const b = {
          imdbId: u.searchParams.get('imdbId') || '', tmdbId: u.searchParams.get('tmdbId') || '',
          tvdbId: u.searchParams.get('tvdbId') || '', title: u.searchParams.get('title') || '',
          year: u.searchParams.get('year') || ''
        };
        if (svc === 'sonarr') {
          const r = await sonarrLookupBest(b);
          if (!r.ok) return sendJSON(res, 502, { items: [], message: 'lookup failed' });
          const items = r.hit ? [r.hit].concat((r.items || []).filter(x => String(x.tvdbId || '') !== String(r.hit.tvdbId || '') || String(x.title || '') !== String(r.hit.title || ''))) : (r.items || []);
          return sendJSON(res, 200, { items: items.slice(0, 20), matchedBy: (r.tried || []).map(x => x.kind) });
        }
        const term = addTerm(svc, b);
        if (!term) return sendJSON(res, 400, { items: [], message: 'nothing to look up' });
        const r = await arrLookup(svc, term);
        if (!r.ok) return sendJSON(res, 502, { items: [], message: 'lookup failed' });
        return sendJSON(res, 200, { items: r.items.slice(0, 20) });
      }

      if (p === '/api/library/check' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const items = Array.isArray(b.items) ? b.items : [];
        if (!items.length) return sendJSON(res, 200, { added: {} });
        return sendJSON(res, 200, { added: await libraryCheck(items) });
      }

      // ---- search every missing episode (rescan first, then search) ----
      // ---- SABnzbd queue + history (any signed-in user; read-only) ----
      if (p === '/api/sab' && req.method === 'GET') {
        const cfg = readConfig().sab;
        if (!cfg.url || !cfg.apiKey) return sendJSON(res, 200, { configured: false });
        const limit = Math.min(100, Number(u.searchParams.get('history')) || 30);
        const [q, h] = await Promise.all([
          memo('activity:sab:queue', ACTIVITY_TTL_MS, () => sabCall('queue')),
          memo('activity:sab:history:' + limit, ACTIVITY_TTL_MS, () => sabCall('history', '&limit=' + limit))
        ]);
        if (!q.ok && !h.ok) { logError('sabnzbd', q.message || h.message, cfg.url); return sendJSON(res, 200, { configured: true, error: q.message || h.message }); }
        return sendJSON(res, 200, sabSlim(q.ok ? q.data : null, h.ok ? h.data : null));
      }

      // ---- Download Activity Center: SABnzbd + Radarr/Sonarr activity in one read-only view ----
      if (p === '/api/download-activity' && req.method === 'GET') {
        try { return sendJSON(res, 200, await downloadActivitySnapshot(me, u.searchParams.get('history'))); }
        catch (e) { logError('download-activity', e.message, me.username); return sendJSON(res, 502, { message: 'Could not build download activity: ' + e.message }); }
      }

      // ---- Spotify (per-user link) ----
      if (p.startsWith('/api/spotify/')) {
        let b = {}; if (req.method === 'POST') { try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {} }
        const r = await spotifyRoute(p.slice('/api/spotify'.length), req.method, b, me, req, u);
        if (r) return sendJSON(res, r.status, r.body);
      }

      // ---- music (Lidarr) ----
      if (p === '/api/music/search' && req.method === 'GET') return sendJSON(res, 200, await musicSearch(u.searchParams.get('q') || ''));
      if (p === '/api/music/artist' && req.method === 'GET') return sendJSON(res, 200, await musicArtist({ id: u.searchParams.get('id'), foreignArtistId: u.searchParams.get('foreignArtistId') }));
      if (p === '/api/music/add' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        const r = await musicAdd(b, me, req);
        return sendJSON(res, r.status, r.body);
      }

      // ---- Media Resolver / path mappings / per-user watch progress ----
      if (p === '/api/playback/progress' && req.method === 'GET') {
        const rel = u.searchParams.get('path') || '';
        return sendJSON(res, 200, rel ? { item: watchProgressForPath(me.username, rel) } : { items: watchContinueForUser(me.username, 50) });
      }
      if (p === '/api/playback/progress' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        const item = saveWatchProgress(me.username, b);
        if (!item) return sendJSON(res, 400, { message:'Missing playback path' });
        try { watchHistory.fromPlayer(me, req, b); } catch (e) { logError('history', e.message, 'player report'); }
        return sendJSON(res, 200, { ok:true, item });
      }
      if (p === '/api/admin/path-mappings' && req.method === 'GET') {
        const cfg = readConfig();
        return sendJSON(res, 200, {
          rules: normalizePathMappings(cfg.playback && cfg.playback.pathMappings),
          source: cfg.webdav.source === 'local' ? 'local' : 'webdav',
          sourceRoot: cfg.webdav.source === 'local' ? (cfg.webdav.localPath || '') : (cfg.webdav.folder || '/'),
          radarrRoot: cfg.radarr.rootFolderPath || '', sonarrRoot: cfg.sonarr.rootFolderPath || ''
        });
      }
      if (p === '/api/admin/path-mappings' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        const cfg = readConfig();
        cfg.playback = Object.assign({}, DEFAULT_CONFIG.playback, cfg.playback || {});
        cfg.playback.pathMappings = normalizePathMappings(b.rules);
        writeConfig(cfg);
        return sendJSON(res, 200, { ok:true, rules:cfg.playback.pathMappings });
      }
      if (p === '/api/admin/path-mappings/test' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        try { return sendJSON(res, 200, await pathMappingTest(b)); }
        catch (e) { return sendJSON(res, 400, { message:e.message }); }
      }
      if (p === '/api/admin/media/diagnostics' && req.method === 'GET') {
        const rel = u.searchParams.get('path') || '';
        if (!rel) return sendJSON(res, 400, { message:'Missing media path' });
        return sendJSON(res, 200, await playbackDiagnostics(rel));
      }

      // ---- MEDIARR 2.0 unified intelligence / requests / notifications / automation ----
      if (p === '/api/v2/intelligence' && req.method === 'GET') {
        try { return sendJSON(res, 200, await v2Intelligence(me)); }
        catch(e){ logError('v2-intelligence',e.message,me.username); return sendJSON(res,502,{message:'Could not build Media Intelligence snapshot: '+e.message}); }
      }
      if (p === '/api/v2/search' && req.method === 'GET') {
        try { return sendJSON(res,200,await v2UniversalSearch(u.searchParams.get('q')||'')); }
        catch(e){ return sendJSON(res,502,{message:e.message}); }
      }
      if (p === '/api/v2/requests' && req.method === 'GET') return sendJSON(res,200,{items:v2Requests(me)});
      if (p === '/api/v2/notifications' && req.method === 'GET') {
        const items=v2InboxFor(me.username); return sendJSON(res,200,{items:items.slice(0,200),unread:items.filter(x=>!x.read).length});
      }
      if (p === '/api/v2/notifications/read' && req.method === 'POST') {
        let b={};try{b=JSON.parse((await readBody(req))||'{}');}catch(_){}
        v2MarkInbox(me.username,Array.isArray(b.ids)?b.ids:[],!!b.all); return sendJSON(res,200,{ok:true});
      }
      if (p === '/api/v2/admin/repair' && req.method === 'POST') {
        if(me.role!=='admin')return sendJSON(res,403,{message:'Admin only'});
        let b={};try{b=JSON.parse((await readBody(req))||'{}');}catch(_){}
        const r=await v2Repair(b); return sendJSON(res,r.ok?200:502,r);
      }
      if (p === '/api/v2/admin/automation' && req.method === 'GET') {
        if(me.role!=='admin')return sendJSON(res,403,{message:'Admin only'});
        return sendJSON(res,200,v2State().automation);
      }
      if (p === '/api/v2/admin/automation' && req.method === 'POST') {
        if(me.role!=='admin')return sendJSON(res,403,{message:'Admin only'});
        let b={};try{b=JSON.parse((await readBody(req))||'{}');}catch(_){}
        const a=v2State().automation;
        if(b.enabled!=null)a.enabled=!!b.enabled;
        if(['report','repair'].includes(b.mode))a.mode=b.mode;
        if(b.intervalMinutes!=null)a.intervalMinutes=Math.max(15,Math.min(1440,Number(b.intervalMinutes)||60));
        for(const k of ['plexScanAfterImport','searchMissingMovies','searchMissingEpisodes'])if(b[k]!=null)a[k]=!!b[k];
        if(b.minFreeGB!=null)a.minFreeGB=Math.max(0,Number(b.minFreeGB)||0);
        v2Save(); return sendJSON(res,200,a);
      }
      if (p === '/api/v2/admin/automation/run' && req.method === 'POST') {
        if(me.role!=='admin')return sendJSON(res,403,{message:'Admin only'});
        let b={};try{b=JSON.parse((await readBody(req))||'{}');}catch(_){}
        try{return sendJSON(res,200,await v2AutomationRun(b.mode==='repair'?'repair':'report'));}catch(e){return sendJSON(res,502,{message:e.message});}
      }

      // ---- configuration backups ----
      if (p === '/api/admin/backups' && req.method === 'GET') {
        const cfg = readConfig().backup;
        return sendJSON(res, 200, { backups: listBackups(), onChange: cfg.onChange, everyDays: cfg.everyDays, keep: cfg.keep, dir: BACKUP_DIR, includes: BACKUP_FILES });
      }
      if (p === '/api/admin/backups/create' && req.method === 'POST') {
        const r = createBackup('manual');
        return sendJSON(res, r.ok ? 200 : 502, Object.assign(r, { backups: listBackups() }));
      }
      if (p === '/api/admin/backups/download' && req.method === 'GET') {
        const name = path.basename(String(u.searchParams.get('name') || ''));
        if (!/^mediarr-config-.*\.json$/.test(name)) return sendJSON(res, 400, { message: 'Bad backup name' });
        const f = path.join(BACKUP_DIR, name);
        if (!fs.existsSync(f)) return sendJSON(res, 404, { message: 'That backup no longer exists' });
        const body = fs.readFileSync(f);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="' + name + '"', 'Content-Length': body.length });
        return res.end(body);
      }
      if (p === '/api/admin/backups/delete' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const name = path.basename(String(b.name || ''));
        if (!/^mediarr-config-.*\.json$/.test(name)) return sendJSON(res, 400, { message: 'Bad backup name' });
        try { fs.unlinkSync(path.join(BACKUP_DIR, name)); } catch (e) {}
        return sendJSON(res, 200, { ok: true, backups: listBackups() });
      }
      if (p === '/api/admin/backups/restore' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        let data = b.data || null;
        if (!data && b.name) {
          const name = path.basename(String(b.name));
          if (!/^mediarr-config-.*\.json$/.test(name)) return sendJSON(res, 400, { message: 'Bad backup name' });
          try { data = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, name), 'utf8')); }
          catch (e) { return sendJSON(res, 404, { message: 'Could not read that backup' }); }
        }
        if (!data) return sendJSON(res, 400, { message: 'Nothing to restore' });
        const r = restoreBackup(data, { only: Array.isArray(b.only) && b.only.length ? b.only : null });
        if (!r.ok && !(r.restored || []).length) return sendJSON(res, 400, { ok: false, message: r.message || (r.failed || []).join('; ') });
        notify('errors', '♻ Configuration restored', 'Restored: ' + r.restored.join(', '), 'warn');
        return sendJSON(res, 200, r);
      }

      // ---- notifications ----
      if (p === '/api/admin/notify' && req.method === 'GET') {
        const c = readConfig().notify;
        return sendJSON(res, 200, { enabled: !!c.enabled, events: c.events || {}, kinds: NOTIFY_KINDS, media: notifyMedia.settings(readConfig()),
          tmdb: !!(readConfig().tmdb || {}).apiKey,
          targets: (c.targets || []).map(t => ({ id: t.id, kind: t.kind, name: t.name, url: maskUrl(t.url), extra: t.extra ? '••••' : '', enabled: t.enabled !== false })) });
      }
      if (p === '/api/admin/notify' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const cur = readConfig();
        if (b.enabled != null) cur.notify.enabled = !!b.enabled;
        if (b.events) cur.notify.events = Object.assign({}, cur.notify.events, b.events);
        if (b.media && typeof b.media === 'object') {
          const m = notifyMedia.settings(cur), inc = b.media;
          if (inc.enabled != null) m.enabled = !!inc.enabled;
          if (['poster', 'backdrop', 'none'].includes(inc.artwork)) m.artwork = inc.artwork;
          if (inc.links && typeof inc.links === 'object') for (const k of Object.keys(m.links)) if (inc.links[k] != null) m.links[k] = !!inc.links[k];
          cur.notify.media = m;
        }
        if (Array.isArray(b.targets)) {
          const existing = cur.notify.targets || [];
          cur.notify.targets = b.targets.slice(0, 20).map((t, i) => {
            const prev = existing.find(x => x.id === t.id);
            // a masked url means "unchanged" — keep the stored secret
            const url = (t.url && !String(t.url).includes('…')) ? String(t.url).trim() : (prev ? prev.url : '');
            return { id: String(t.id || ('n' + Date.now() + i)).slice(0, 40),
                     kind: NOTIFY_KINDS.includes(t.kind) ? t.kind : 'webhook',
                     name: String(t.name || t.kind || 'Notification').slice(0, 60),
                     url, extra: (t.extra && !String(t.extra).includes('•')) ? String(t.extra).trim().slice(0, 200) : (prev ? prev.extra : ''),
                     enabled: t.enabled !== false };
          }).filter(t => t.url);
        }
        writeConfig(cur);
        return sendJSON(res, 200, { ok: true, targets: (cur.notify.targets || []).map(t => ({ id: t.id, kind: t.kind, name: t.name, url: maskUrl(t.url), enabled: t.enabled !== false })) });
      }
      if (p === '/api/admin/notify/test' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const cur = readConfig().notify;
        const t = (cur.targets || []).find(x => x.id === String(b.id || ''));
        if (!t) return sendJSON(res, 404, { ok: false, message: 'Save the notification first, then test it' });
        const r = await sendNotification(t, { event: 'test', title: '🔔 MEDIARR test', message: 'If you can read this, notifications are working.', level: 'info' });
        if (!r.ok) return sendJSON(res, 502, { ok: false, message: r.message });
        // then an example of a media card, made from something in the library
        let sample = '';
        if (b.sample !== false && notifyMedia.settings(readConfig()).enabled) {
          const lc = readLibCache();
          const pick = (svc, pred) => { const items = (lc[svc] && lc[svc].items) || []; const ok = items.filter(pred); return ok.length ? ok[Math.floor(Math.random() * ok.length)] : null; };
          let ctx = null, title = '';
          const mv = pick('radarr', x => x.hasFile) || pick('radarr', () => true);
          const sh = !mv && pick('sonarr', () => true);
          if (mv) { ctx = { svc: 'radarr', item: { id: mv.id, title: mv.title } }; title = '🎬 ' + mv.title + (mv.year ? ' (' + mv.year + ')' : ''); }
          else if (sh) { ctx = { svc: 'sonarr', item: { id: sh.id, title: sh.title } }; title = '📺 ' + sh.title + (sh.year ? ' (' + sh.year + ')' : ''); }
          if (ctx) {
            const card = await notifyMedia.build(ctx);
            if (card) {
              const r2 = await sendNotification(t, { event: 'test', title, message: 'Example: this is how adds and downloads will look.', level: 'good', card });
              sample = r2.ok ? 'sent' : 'failed: ' + r2.message;
            } else sample = 'no details found';
          } else sample = 'library empty';
        }
        return sendJSON(res, 200, { ok: true, sample });
      }

      // ---- error log & login security ----
      if (p === '/api/admin/errors' && req.method === 'GET') {
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        return sendJSON(res, 200, Object.assign(store.errors.list({ q, limit: 200 }), { lockouts: loginLockouts() }));
      }
      if (p === '/api/admin/errors' && req.method === 'DELETE') {
        store.errors.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (p === '/api/admin/login-unlock' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        if (b.key) loginFails.delete(String(b.key)); else loginFails.clear();
        return sendJSON(res, 200, { ok: true, lockouts: loginLockouts() });
      }

      // ---- Docker container controls (admin only) ----
      if (p === '/api/admin/docker' && req.method === 'GET') {
        return sendJSON(res, 200, await dockerControlStatus());
      }
      if (p === '/api/admin/docker/config' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req) || '{}');
        const c = readConfig();
        c.dockerControl = Object.assign({}, DEFAULT_CONFIG.dockerControl, c.dockerControl || {});
        if (body.enabled != null) c.dockerControl.enabled = !!body.enabled;
        if (body.allowedContainers != null) c.dockerControl.allowedContainers = normalizeDockerAllowed(body.allowedContainers);
        writeConfig(c);
        _dockerApiVersion = null;
        return sendJSON(res, 200, await dockerControlStatus());
      }
      if (p === '/api/admin/docker/action' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req) || '{}');
        const action = String(body.action || '').toLowerCase();
        const requested = String(body.container || '').trim().replace(/^\/+/, '');
        if (!['start', 'stop', 'restart', 'update'].includes(action)) return sendJSON(res, 400, { message: 'Action must be start, stop, restart, or update' });
        const cfg = readConfig().dockerControl || DEFAULT_CONFIG.dockerControl;
        if (!cfg.enabled) return sendJSON(res, 409, { message: 'Docker controls are disabled' });
        const allowed = normalizeDockerAllowed(cfg.allowedContainers).map(x => x.toLowerCase());
        if (!requested || !allowed.includes(requested.toLowerCase())) return sendJSON(res, 403, { message: 'Container is not on the Docker allow-list' });
        const list = await dockerAllowedContainers();
        const matches = list.filter(c => String(c.allowedAs || '').toLowerCase() === requested.toLowerCase() || String(c.name || '').toLowerCase() === requested.toLowerCase() || String(c.service || '').toLowerCase() === requested.toLowerCase());
        if (!matches.length) return sendJSON(res, 404, { message: 'Allowed container was not found' });
        if (matches.length > 1) return sendJSON(res, 409, { message: 'More than one container matches "' + requested + '". Use unique container names in the allow-list.' });
        const target = matches[0];
        if (target.self) return sendJSON(res, 409, { message: 'MEDIARR cannot be controlled from this panel; use System Update for MEDIARR itself' });
        if (action === 'update') {
          if (!target.updatable) return sendJSON(res, 409, { message: 'This container uses an immutable image digest/ID and cannot be updated from this panel' });
          const result = await dockerUpdateAllowedContainer(target);
          try { logAdd({ ts: Date.now(), type: 'docker', title: 'update ' + target.name + (result.updated ? '' : ' (already current)'), username: me.username, role: me.role, ip: clientIp(req), service: 'docker' }); } catch (_) {}
          const after = await dockerAllowedContainers();
          const current = after.find(c => String(c.allowedAs || '').toLowerCase() === requested.toLowerCase() || String(c.name || '').toLowerCase() === target.name.toLowerCase() || String(c.service || '').toLowerCase() === requested.toLowerCase()) || target;
          return sendJSON(res, 200, { ok: true, action, updated: !!result.updated, message: result.message, image: result.image, previousImageId: result.previousImageId || '', imageId: result.imageId || '', container: current });
        }
        const apiAction = action === 'start' ? '/start' : action === 'stop' ? '/stop?t=10' : '/restart?t=10';
        await dockerApi('POST', '/containers/' + encodeURIComponent(target.fullId) + apiAction, 25000);
        try { logAdd({ ts: Date.now(), type: 'docker', title: action + ' ' + target.name, username: me.username, role: me.role, ip: clientIp(req), service: 'docker' }); } catch (_) {}
        const after = await dockerAllowedContainers();
        const current = after.find(c => c.fullId === target.fullId) || target;
        return sendJSON(res, 200, { ok: true, action, container: current });
      }

      // ---- system update (GitHub Releases + optional Docker self-update) ----
      if (p === '/api/admin/update' && req.method === 'GET') {
        return sendJSON(res, 200, await updateStatus(u.searchParams.get('fresh') === '1'));
      }
      if (p === '/api/admin/update/config' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        const cur = readConfig(); cur.update = Object.assign({}, DEFAULT_CONFIG.update, cur.update || {});
        if (b.enabled != null) cur.update.enabled = !!b.enabled;
        if (!UPDATE_REPO_ENV && b.repo != null) {
          const repo = normalizeUpdateRepo(b.repo);
          if (String(b.repo || '').trim() && !repo) return sendJSON(res, 400, { message: 'Repository must look like owner/repository' });
          cur.update.repo = repo;
        }
        writeConfig(cur); _updateReleaseCache = { key:'', at:0, value:null };
        return sendJSON(res, 200, await updateStatus(true));
      }
      if (p === '/api/admin/update/apply' && req.method === 'POST') {
        const st = await updateStatus(true);
        if (!st.enabled) return sendJSON(res, 409, { message: 'Update checks are disabled' });
        if (!st.latest) return sendJSON(res, 502, { message: st.message || 'Could not resolve the latest release' });
        if (!st.canAutoUpdate) return sendJSON(res, 409, { message: st.autoUpdateReason || 'Automatic Docker update is unavailable' });
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        if (!st.updateAvailable && !b.force) return sendJSON(res, 409, { message: 'MEDIARR is already up to date' });
        const backup = createBackup('pre-update-' + cleanVersion(st.latest.version));
        if (!backup.ok) return sendJSON(res, 502, { message: 'Could not create the pre-update backup: ' + (backup.message || 'unknown error') });
        await pullDockerImage(st.latest.image);
        const helper = await launchUpdateHelper(st.latest.image, st.latest);
        try { logAdd({ ts: Date.now(), type: 'system', title: 'update ' + APP_VERSION + ' → ' + st.latest.version, username: me.username, role: me.role, ip: clientIp(req), service: 'mediarr' }); } catch (_) {}
        return sendJSON(res, 202, { ok: true, message: 'Update helper launched. MEDIARR will restart.', backup: backup.name, targetVersion: st.latest.version, targetImage: st.latest.image, helper: helper.helper });
      }

      // ---- system info & admin commands ----
      if (p === '/api/admin/system' && req.method === 'GET') {
        const cfg = readConfig().shell;
        const cmds = (cfg.commands || []).map(c => Object.assign({ id: c.id, name: c.name, cmd: c.cmd, confirm: c.confirm !== false }, commandNeedsRoot(c.cmd)));
        return sendJSON(res, 200, { system: systemInfo(), sudo: sudoCheck(), enabled: !!cfg.enabled, commands: cmds, history: SHELL_LOG.slice(0, 20) });
      }
      if (p === '/api/admin/shell/commands' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const cur = readConfig();
        if (b.enabled != null) cur.shell.enabled = !!b.enabled;
        if (Array.isArray(b.commands)) {
          cur.shell.commands = b.commands.slice(0, 20).map((c, i) => ({
            id: String(c.id || ('cmd' + Date.now() + i)).slice(0, 40),
            name: String(c.name || 'Command').trim().slice(0, 60),
            cmd: String(c.cmd || '').trim().slice(0, 500),
            confirm: c.confirm !== false
          })).filter(c => c.cmd);
        }
        writeConfig(cur);
        const cmds = cur.shell.commands.map(c => Object.assign({ id: c.id, name: c.name, cmd: c.cmd, confirm: c.confirm }, commandNeedsRoot(c.cmd)));
        return sendJSON(res, 200, { ok: true, enabled: cur.shell.enabled, commands: cmds });
      }
      if (p === '/api/admin/shell/run' && req.method === 'POST') {
        const cfg = readConfig().shell;
        if (!cfg.enabled) return sendJSON(res, 403, { ok: false, message: 'Commands are turned off in Settings' });
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        // Only a saved command can run, addressed by id — never a string from the request.
        const entry = (cfg.commands || []).find(c => c.id === String(b.id || ''));
        if (!entry) return sendJSON(res, 404, { ok: false, message: 'No saved command with that id' });
        return runSavedCommand(entry, me, rec => sendJSON(res, 200, { ok: rec.code === 0, result: rec }));
      }

      // ---- RSS release feeds (admin) ----
      if (p === '/api/admin/rss' && req.method === 'GET') return sendJSON(res, 200, rssStatus());
      if (p === '/api/admin/rss/check' && req.method === 'POST') {
        const r = await runRssCheck(true);
        return sendJSON(res, 200, Object.assign({ ok: true }, r, rssStatus()));
      }
      if (p === '/api/admin/rss/test' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const url = String(b.url || '').trim();
        if (!/^https?:\/\//i.test(url)) return sendJSON(res, 400, { ok: false, message: 'Enter a feed URL starting with http(s)://' });
        const f = await fetchFeed(url);
        if (!f.ok) return sendJSON(res, 502, { ok: false, message: f.message });
        const preview = f.items.slice(0, 8).map(it => {
          const rel = parseRelease(it.title);
          return { release: it.title, parsed: rel ? (rel.kind + ': ' + rel.title + (rel.year ? ' (' + rel.year + ')' : '')) : 'unrecognised' };
        });
        return sendJSON(res, 200, { ok: true, items: f.items.length, preview });
      }
      if (p === '/api/admin/rss/log' && req.method === 'DELETE') {
        const st = readRss(); st.log = []; writeRss();
        return sendJSON(res, 200, { ok: true });
      }

      // ---- Plex stream blocking (admin) ----
      if (p === '/api/admin/plexblock/log' && req.method === 'GET') {
        const all = store.blocks.recent();
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        const limit = Math.min(500, Number(u.searchParams.get('limit')) || 200);
        const list = q ? all.filter(e => ((e.user || '') + ' ' + (e.ip || '') + ' ' + (e.device || '') + ' ' + (e.item || '') + ' ' + (e.rule || '')).toLowerCase().includes(q)) : all;
        return sendJSON(res, 200, { events: list.slice(0, limit), total: list.length, all: all.length });
      }
      if (p === '/api/admin/plexblock/log' && req.method === 'DELETE') {
        store.blocks.clear();
        return sendJSON(res, 200, { ok: true, events: [] });
      }
      if (p === '/api/admin/plexblock' && req.method === 'GET') {
        const c = readConfig().plexBlock;
        return sendJSON(res, 200, { enabled: !!c.enabled, ips: c.ips || [], message: c.message || '', events: store.blocks.recent(50) });
      }
      if (p === '/api/admin/plexblock/test' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const r = await enforcePlexBlocks();
        return sendJSON(res, 200, Object.assign({ ok: true }, r, { events: store.blocks.recent(20) }));
      }
      // ---- manual Radarr/Sonarr release search + grab ----
      if (p === '/api/releases' && req.method === 'GET') {
        const svc = u.searchParams.get('svc') === 'sonarr' ? 'sonarr' : 'radarr';
        const r = await manualReleaseSearch(svc, {
          movieId: u.searchParams.get('movieId'), episodeId: u.searchParams.get('episodeId'),
          seriesId: u.searchParams.get('seriesId'), seasonNumber: u.searchParams.get('seasonNumber')
        });
        return sendJSON(res, r.ok ? 200 : (r.status || 502), r.ok ? { ok: true, service: svc, items: r.items } : { ok: false, message: r.message });
      }
      if (p === '/api/releases/grab' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const svc = b.svc === 'sonarr' ? 'sonarr' : 'radarr';
        const r = await manualReleaseGrab(svc, b);
        if (r.ok) notify('added', '⬇ Manual release grabbed', (b.title ? String(b.title).slice(0, 120) : 'Release') + ' sent to ' + (svc === 'radarr' ? 'Radarr' : 'Sonarr') + ' by ' + me.username, 'good');
        return sendJSON(res, r.ok ? 200 : (r.status || 502), r.ok ? { ok: true, message: 'Release sent to ' + (svc === 'radarr' ? 'Radarr' : 'Sonarr') } : { ok: false, message: r.message });
      }

      if (p === '/api/command' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const svc = svcParam(b.svc);
        if (!b.cmd || !b.cmd.name) return sendJSON(res, 400, { ok: false, message: 'Missing command' });
        const r = await arrCommand(svc, b.cmd);
        return sendJSON(res, r.ok ? 200 : 502, r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message });
      }
      if (p === '/api/tv/missing/status' && req.method === 'GET') return sendJSON(res, 200, missStatus());
      if (p === '/api/tv/missing/stop' && req.method === 'POST') {
        if (missJob && missJob.status === 'running') { missJob.status = 'stopped'; if (missTimer) clearTimeout(missTimer); }
        return sendJSON(res, 200, missStatus());
      }
      if (p === '/api/tv/missing/start' && req.method === 'POST') {
        if (missJob && (missJob.status === 'running' || missJob.status === 'scanning')) return sendJSON(res, 409, { message: 'A missing-episode search is already running' });
        const cfg = readConfig().sonarr;
        if (!cfg.url || !cfg.apiKey) return sendJSON(res, 400, { message: 'Sonarr is not configured' });
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        missJob = { list: [], total: 0, index: 0, missing: 0, searched: 0, failed: 0, log: [],
                    status: 'scanning', phase: 'Scanning your library…', startedAt: Date.now(), seriesName: '',
                    scanned: 0, candidates: 0, knownMissing: 0,
                    gapMs: Math.max(0, Math.min(60000, Number(b.gapSeconds || 3) * 1000)) };
        missLog('▶', '', 'fast scan started');
        // Kick off the quick discovery pass, then work only the shows that need it.
        (async () => {
          try {
            const all = await arrListAll('sonarr', '/api/v3/series');
            const monitored = all.ok ? all.items.filter(x => x.monitored !== false) : [];
            missJob.scanned = monitored.length;
            let cands = [];
            const fast = await fastMissingScanLive(); memoClear('missing:');
            if (fast.ok && fast.series.length) {
              const okIds = new Set(monitored.map(x => Number(x.id)));
              cands = fast.series.filter(x => !okIds.size || okIds.has(Number(x.id)));
              missJob.knownMissing = fast.episodes;
              missLog('✓', '', 'Sonarr reports ' + fast.episodes + ' missing episode(s) across ' + cands.length + ' show(s)');
            } else {
              cands = statsMissingScan(monitored);
              missJob.knownMissing = cands.reduce((a, x) => a + x.count, 0);
              missLog('✓', '', 'narrowed by episode counts → ' + cands.length + ' show(s) look incomplete');
            }
            if (Array.isArray(b.seriesIds) && b.seriesIds.length) cands = cands.filter(x => b.seriesIds.map(Number).includes(Number(x.id)));
            missJob.list = cands; missJob.total = cands.length; missJob.candidates = cands.length;
            if (!cands.length) {
              missJob.status = 'done'; missJob.phase = '';
              missLog('•', '', 'nothing missing — checked ' + monitored.length + ' monitored show(s)');
              return;
            }
            missJob.status = 'running';
            missJob.phase = 'Rescanning and searching ' + cands.length + ' show(s)';
            missLog('▶', '', 'skipping ' + Math.max(0, monitored.length - cands.length) + ' complete show(s) · working ' + cands.length);
            missTimer = setTimeout(missStep, 200);
          } catch (e) {
            missJob.status = 'done'; missJob.phase = ''; missLog('⚠', '', 'scan failed: ' + (e.message || 'error'));
          }
        })();
        return sendJSON(res, 200, missStatus());
      }
      if (p === '/api/tv/season-monitor' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const r = await seasonMonitor(Number(b.seriesId), Number(b.seasonNumber), b.monitored !== false);
        if (!r.ok) return sendJSON(res, 502, { ok: false, message: r.message });
        // keep the episodes in step with the season
        const eps = await seriesEpisodes(Number(b.seriesId));
        const ids = eps.items.filter(e => Number(e.seasonNumber) === Number(b.seasonNumber)).map(e => e.id);
        const em = await episodeMonitor(ids, b.monitored !== false);
        return sendJSON(res, 200, { ok: true, episodes: ids.length, episodesOk: em.ok, message: em.ok ? 'Season updated' : em.message });
      }
      if (p === '/api/tv/episode-monitor' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const r = await episodeMonitor(Array.isArray(b.episodeIds) ? b.episodeIds : [], b.monitored !== false);
        return sendJSON(res, r.ok ? 200 : 502, r.ok ? { ok: true } : { ok: false, message: r.message });
      }
      if (p === '/api/tv/series' && req.method === 'GET') {
        const got = await arrItem('sonarr', Number(u.searchParams.get('seriesId')));
        return sendJSON(res, got.ok ? 200 : 502, got.ok ? { item: got.item } : { item: null, message: 'Could not read the series' });
      }
      if (p === '/api/tv/episodes' && req.method === 'GET') {
        const r = await seriesEpisodes(Number(u.searchParams.get('seriesId')));
        return sendJSON(res, 200, { items: r.items });
      }
      if (p === '/api/media/detail' && req.method === 'GET') {
        const q = {
          type: u.searchParams.get('type') || 'movie',
          arrId: u.searchParams.get('arrId') || '',
          imdbId: u.searchParams.get('imdbId') || '',
          tmdbId: u.searchParams.get('tmdbId') || '',
          tvdbId: u.searchParams.get('tvdbId') || '',
          title: u.searchParams.get('title') || '',
          year: u.searchParams.get('year') || ''
        };
        return sendJSON(res, 200, await unifiedMediaDetail(q, me));
      }
      if (p === '/api/movie/fileinfo' && req.method === 'GET') {
        let id = Number(u.searchParams.get('id')) || 0;
        if (!id) {
          // resolve from an imdb/tmdb id so callers don't need Radarr's internal id
          const imdb = (u.searchParams.get('imdbId') || '').trim();
          const tmdb = (u.searchParams.get('tmdbId') || '').trim();
          if (!imdb && !tmdb) return sendJSON(res, 400, { ok: false, message: 'Missing movie id' });
          const ids = await liveLibraryIds('radarr');
          if ((imdb && !(ids.imdb || []).includes(imdb)) && (tmdb && !(ids.tmdb || []).includes(String(tmdb)))) {
            return sendJSON(res, 200, { ok: true, hasFile: false, inLibrary: false });
          }
          const all = await arrListAll('radarr', '/api/v3/movie');
          if (all.ok) {
            const hit = all.items.find(x => (imdb && String(x.imdbId || '').toLowerCase() === imdb.toLowerCase()) || (tmdb && String(x.tmdbId) === String(tmdb)));
            if (hit) id = hit.id;
          }
          if (!id) {
            const k = keptMovies.find({ tmdbId: tmdb, imdbId: imdb });
            if (k) return sendJSON(res, 200, Object.assign(movieFileInfoOf(keptMovies.asRadarrItem(k), k.movieFile), { inLibrary: true, kept: true }));
            return sendJSON(res, 200, { ok: true, hasFile: false, inLibrary: false });
          }
        }
        const info = await movieFileInfo(id);
        if (info.ok) info.inLibrary = true;
        return sendJSON(res, 200, info);
      }
      if (p === '/api/update' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const r = await updateArrItem(b, me);
        return sendJSON(res, r.status, r.body);
      }

      // ---- one place to add a movie / series ----
      if (p === '/api/add' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const r = await addToArr(b, me, req);
        return sendJSON(res, r.status, r.body);
      }

      // ---- live "is it already added?" index (short TTL, used by search) ----
      if (p === '/api/session/keepalive' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        keepSessionAlive(req, res, b.what || 'playing');
        if (b.what) markMediaActivity(me, b.what, b.path || '');
        const tok = parseCookies(req).mediarr_session;
        const s = tok ? sessions.get(tok) : null;
        return sendJSON(res, 200, { ok: true, expiresIn: s ? Math.max(0, Math.round((s.expires - Date.now()) / 1000)) : 0 });
      }
      if (p === '/api/session/activity' && req.method === 'GET') {
        const tok = parseCookies(req).mediarr_session;
        const s = tok ? sessions.get(tok) : null;
        return sendJSON(res, 200, {
          expiresIn: s ? Math.max(0, Math.round((s.expires - Date.now()) / 1000)) : 0,
          lastActivity: s && s.lastActivity ? s.lastActivity : null,
          active: activeMediaList(120000)
        });
      }
      if (p === '/api/library/ids' && req.method === 'GET') {
        const svc = u.searchParams.get('svc') === 'sonarr' ? 'sonarr' : 'radarr';
        const ids = await liveLibraryIds(svc, u.searchParams.get('fresh') === '1');
        return sendJSON(res, 200, ids);
      }

      // ---- cached library (fast Movies / Shows browsers) ----
      if (p === '/api/library/list' && req.method === 'GET') {
        const svc = svcParam(u.searchParams.get('svc'));
        const cfg = readConfig()[svc];
        if (!cfg.url || !cfg.apiKey) return sendJSON(res, 200, { items: [], configured: false });
        const c = readLibCache()[svc];
        const fresh = u.searchParams.get('fresh') === '1';
        const ageMs = c && c.ts ? (Date.now() - c.ts) : Infinity;
        const sonarrCacheStillHot = svc !== 'sonarr' || ageMs < SONARR_LIBRARY_MAX_AGE_MS;
        if (!fresh && c && c.items && sonarrCacheStillHot) {
          return sendJSON(res, 200, { items: c.items, cached: true, ts: c.ts, ageMinutes: Math.round(ageMs / 60000), ageSeconds: Math.round(ageMs / 1000), configured: true });
        }
        const r = await arrListAll(svc, ARR_META[svc].api + '/' + ARR_META[svc].list);
        if (!r.ok) return sendJSON(res, 200, { items: [], configured: true, error: 'Could not read ' + svc + ' (' + (r.shape || 'no data') + ')' });
        const items = withKept(svc, r.items, r.items.map(x => slimItem(x, svc)).sort((a, b) => String(a.sortTitle || '').localeCompare(String(b.sortTitle || ''))));
        const cc = readLibCache(); cc[svc] = { items, ts: Date.now(), count: items.length }; writeLibCache();
        return sendJSON(res, 200, { items, cached: false, ts: Date.now(), ageMinutes: 0, configured: true });
      }
      if (p === '/api/library/cached' && req.method === 'GET') {
        const svc = svcParam(u.searchParams.get('svc'));
        const c = readLibCache()[svc];
        if (!c) return sendJSON(res, 200, { items: [], ts: null, cached: false, scanning: libScanning });
        return sendJSON(res, 200, { items: c.items, ts: c.ts, count: c.count, cached: true, ageMinutes: Math.round((Date.now() - c.ts) / 60000), scanning: libScanning });
      }
      if (p === '/api/library/status' && req.method === 'GET') return sendJSON(res, 200, libCacheStatus());
      if (p === '/api/admin/library/diag' && req.method === 'GET') {
        return sendJSON(res, 200, { radarr: await arrProbe('radarr'), sonarr: await arrProbe('sonarr'), lidarr: arrConfigured('lidarr') ? await arrProbe('lidarr') : null });
      }
      if (p === '/api/admin/library/scan' && req.method === 'POST') {
        if (libScanning) return sendJSON(res, 200, Object.assign({ started: false, alreadyRunning: true }, libCacheStatus()));
        scanAllLibraries('manual').then(() => scheduleLibScan());
        return sendJSON(res, 200, { started: true });
      }

      // ---- per-user appearance (2.11): theme, font, font size, grid hover delay, grid cover size ----
      if (p === '/api/me/appearance' && req.method === 'GET') { res.setHeader('Cache-Control', 'no-store'); return sendJSON(res, 200, userAppearance(me.username)); }
      if (p === '/api/me/appearance' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const a = sanitizeAppearance(b);
        setUserField(me.username, 'appearance', a);
        return sendJSON(res, 200, a);
      }
      // ---- per-user theme + personal API key ----
      if (p === '/api/me/theme' && req.method === 'GET') return sendJSON(res, 200, userTheme(me.username));
      if (p === '/api/me/theme' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const t = sanitizeTheme(b);
        setUserField(me.username, 'theme', t);
        return sendJSON(res, 200, t);
      }
      if (p === '/api/me/theme' && req.method === 'DELETE') { setUserField(me.username, 'theme', null); return sendJSON(res, 200, { base: 'dark', modes: { dark: {}, light: {} } }); }
      if (p === '/api/me/apikey' && req.method === 'GET') {
        const u2 = findUser(me.username);
        return sendJSON(res, 200, { apiKey: (u2 && u2.apiKey) || '' });
      }
      if (p === '/api/me/apikey' && req.method === 'POST') {
        const key = newApiKey(); setUserField(me.username, 'apiKey', key);
        return sendJSON(res, 200, { apiKey: key });
      }
      if (p === '/api/me/apikey' && req.method === 'DELETE') { setUserField(me.username, 'apiKey', null); return sendJSON(res, 200, { apiKey: '' }); }

      // ---- per-user Plex account ----
      if (p === '/api/plex/user/status' && req.method === 'GET') {
        const px = getUserPlex(me.username);
        return sendJSON(res, 200, { linked: !!(px && px.token), username: (px && px.username) || '', serverConfigured: !!readConfig().plex.url });
      }
      if (p === '/api/plex/user/pin' && req.method === 'POST') {
        const clientId = ensurePlexClientId();
        try {
          const up = await upstream('https://plex.tv/api/v2/pins?strong=true', { method: 'POST', headers: Object.assign({ 'Content-Length': '0' }, plexHeaders(clientId)) });
          if (up.status < 200 || up.status >= 300) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + up.status });
          const j = JSON.parse(up.body.toString('utf8'));
          return sendJSON(res, 200, { id: j.id, code: j.code, authUrl: 'https://app.plex.tv/auth#?clientID=' + encodeURIComponent(clientId) + '&code=' + encodeURIComponent(j.code) + '&context%5Bdevice%5D%5Bproduct%5D=MEDIARR' });
        } catch (e) { return sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message }); }
      }
      if (p === '/api/plex/user/check' && req.method === 'GET') {
        const id = (u.searchParams.get('id') || '').replace(/[^0-9]/g, '');
        if (!id) return sendJSON(res, 400, { message: 'Missing pin id' });
        const r = await plexJson('https://plex.tv/api/v2/pins/' + id, '');
        if (!r.ok) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + r.status });
        const tok = r.data && r.data.authToken;
        if (!tok) return sendJSON(res, 200, { authorized: false });
        const acct = await plexJson('https://plex.tv/api/v2/user', tok);
        const info = acct.ok ? acct.data : {};
        setUserPlex(me.username, { token: tok, rootToken: tok, username: info.username || info.title || '', id: info.id || null, at: Date.now() });
        const home = await plexHomeUsers(tok);
        return sendJSON(res, 200, { authorized: true, username: info.username || info.title || '',
          homeUsers: home.users, multipleProfiles: home.users.length > 1 });
      }
      if (p === '/api/plex/user/home' && req.method === 'GET') {
        const px = getUserPlex(me.username);
        if (!px || !px.token) return sendJSON(res, 400, { message: 'Not signed in to Plex' });
        const h = await plexHomeUsers(px.token);
        return sendJSON(res, 200, { users: h.users, multiple: h.users.length > 1, current: px.username || '' });
      }
      if (p === '/api/plex/user/home/switch' && req.method === 'POST') {
        const px = getUserPlex(me.username);
        if (!px || !px.token) return sendJSON(res, 400, { message: 'Not signed in to Plex' });
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        if (b.id == null) return sendJSON(res, 400, { message: 'Missing profile id' });
        const base = px.rootToken || px.token;   // always switch from the account-level token
        const sw = await plexSwitchHomeUser(base, b.id, b.uuid || '', b.pin || '');
        if (!sw.ok) {
          const e = sw.err || {};
          const detail = e.message ? (': ' + e.message) : '';
          const hint = (e.status === 401 || e.status === 403) ? ' — the PIN was rejected.' : '';
          return sendJSON(res, 502, { message: 'Could not switch profile (HTTP ' + (e.status || '?') + detail + ')' + hint });
        }
        const acct = await plexJson('https://plex.tv/api/v2/user', sw.token);
        const info = acct.ok ? acct.data : {};
        setUserPlex(me.username, { token: sw.token, rootToken: base, username: info.username || info.title || '', id: info.id || null, at: Date.now() });
        return sendJSON(res, 200, { ok: true, username: info.username || info.title || '' });
      }
      if (p === '/api/plex/user/unlink' && req.method === 'POST') { setUserPlex(me.username, null); return sendJSON(res, 200, { linked: false }); }
      if (p === '/api/plex/watchlist' && req.method === 'GET') return plexWatchlist(me.username, res);
      if (p === '/api/plex/watchlist/add' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        return plexWatchlistAction(me.username, b, true, res);
      }
      if (p === '/api/plex/watchlist/remove' && req.method === 'POST') {
        let b = {}; try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        return plexWatchlistAction(me.username, b, false, res);
      }
      if (p === '/api/plex/history' && req.method === 'GET') {
        const lim = Math.min(500, Number(u.searchParams.get('limit')) || 200);
        return plexHistory(me.username, lim, res);
      }
      if (p === '/api/plex/img' && req.method === 'GET') return plexImage(me.username, u.searchParams.get('h') || 'pms', u.searchParams.get('p') || '', res);

      // ---- personalized user home ----
      if (p === '/api/home' && req.method === 'GET') return sendJSON(res, 200, await userHomeData(me));

      // ---- favorite TV shows (per user) ----
      if (p === '/api/favorites' && req.method === 'GET') {
        return sendJSON(res, 200, { favorites: userFavs(me.username) });
      }
      if (p === '/api/favorites' && req.method === 'POST') {
        let body = {};
        try { body = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const item = body.item || {};
        if (!item.title && !item.imdbId && !item.tmdbId && !item.tvdbId) return sendJSON(res, 400, { message: 'Nothing to favorite' });
        const f = readFavs(); if (!f.users) f.users = {};
        const list = f.users[me.username] || [];
        const key = favKey(item);
        const at = list.findIndex(x => x.key === key);
        let favorited;
        if (body.action === 'remove' || (body.action !== 'add' && at >= 0)) {
          if (at >= 0) list.splice(at, 1);
          favorited = false;
        } else {
          if (at < 0) list.push({ key, title: String(item.title || '').slice(0, 200), imdbId: item.imdbId || '', tvdbId: item.tvdbId || null, tmdbId: item.tmdbId || null, poster: String(item.poster || '').slice(0, 500), ts: Date.now() });
          favorited = true;
        }
        f.users[me.username] = list; writeFavs(f);
        return sendJSON(res, 200, { favorited, key, count: list.length });
      }
      if (p === '/api/favorites/upcoming' && req.method === 'GET') return favoritesUpcoming(me.username, res);

      // ---- auto add queue ----
      if (p === '/api/autoadd/status' && req.method === 'GET') return sendJSON(res, 200, autoStatus());
      if (p === '/api/autoadd/stop' && req.method === 'POST') {
        if (!autoJob || autoJob.status !== 'running') return sendJSON(res, 200, autoStatus());
        if (me.role !== 'admin' && autoJob.username !== me.username) return sendJSON(res, 403, { message: 'That job belongs to another user' });
        autoFinish('stopped'); autoLog('⏹', '', 'stopped by ' + me.username); saveAutoJob();
        return sendJSON(res, 200, autoStatus());
      }
      if (p === '/api/autoadd/start' && req.method === 'POST') {
        if (autoJob && autoJob.status === 'running') return sendJSON(res, 409, { message: 'An auto-add job is already running (' + autoJob.index + '/' + autoJob.items.length + ').' });
        let body = {};
        try { body = JSON.parse((await readBody(req)) || '{}'); } catch (e) {}
        const raw = Array.isArray(body.items) ? body.items : [];
        const items = raw.slice(0, 2000).map(x => ({
          kind: x.kind === 'series' ? 'series' : 'movie',
          tmdbId: x.tmdbId || null, imdbId: x.imdbId || '', tvdbId: x.tvdbId || null,
          title: String(x.title || '').slice(0, 200)
        })).filter(x => x.tmdbId || x.imdbId || x.tvdbId || x.title);
        if (!items.length) return sendJSON(res, 400, { message: 'Nothing to add' });
        const mins = Number(readConfig().autoAdd.intervalMinutes);
        autoJob = {
          label: String(body.label || 'Auto add').slice(0, 120),
          username: me.username, role: me.role, dailyLimit: me.dailyLimit || 0, ip: clientIp(req),
          items, index: 0, added: 0, skipped: 0, failed: 0, tooShort: 0, log: [],
          intervalMinutes: Number.isFinite(mins) ? mins : 5,
          minRuntime: Number(readConfig().autoAdd.minRuntime) || 0,
          status: 'running', startedAt: Date.now(), nextAt: null
        };
        autoLog('▶', '', 'queued ' + items.length + ' items · one every ' + autoJob.intervalMinutes + ' min' + (autoJob.minRuntime ? ' · skipping under ' + autoJob.minRuntime + ' min' : ''));
        saveAutoJob();
        if (autoTimer) clearTimeout(autoTimer);
        autoTimer = setTimeout(autoStep, 200);
        return sendJSON(res, 200, autoStatus());
      }
      if (p === '/api/plex/watched' && req.method === 'GET') {
        const w = await plexWatchedIndex();
        const shows = {}; for (const [k, v] of w.shows) shows[k] = v;
        return sendJSON(res, 200, { shows, episodes: w.set.size });
      }

      // ---- Plex sign-in (admin): OAuth PIN flow to capture a token + list servers ----
      if (p === '/api/admin/plex/pin' && req.method === 'POST') {
        const clientId = ensurePlexClientId();
        try {
          const up = await upstream('https://plex.tv/api/v2/pins?strong=true', { method: 'POST', headers: Object.assign({ 'Content-Length': '0' }, plexHeaders(clientId)) });
          if (up.status < 200 || up.status >= 300) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + up.status });
          const j = JSON.parse(up.body.toString('utf8'));
          const authUrl = 'https://app.plex.tv/auth#?clientID=' + encodeURIComponent(clientId) + '&code=' + encodeURIComponent(j.code) + '&context%5Bdevice%5D%5Bproduct%5D=MEDIARR';
          return sendJSON(res, 200, { id: j.id, code: j.code, authUrl });
        } catch (e) { return sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message }); }
      }
      if (p === '/api/admin/plex/check' && req.method === 'GET') {
        const id = (u.searchParams.get('id') || '').replace(/[^0-9]/g, '');
        if (!id) return sendJSON(res, 400, { message: 'Missing pin id' });
        try {
          const up = await upstream('https://plex.tv/api/v2/pins/' + id, { headers: plexHeaders(ensurePlexClientId()) });
          if (up.status < 200 || up.status >= 300) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + up.status });
          const j = JSON.parse(up.body.toString('utf8'));
          return sendJSON(res, 200, { authorized: !!j.authToken, token: j.authToken || '' });
        } catch (e) { return sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message }); }
      }
      if (p === '/api/admin/plex/servers' && req.method === 'POST') {
        let token = '';
        try { token = String((JSON.parse((await readBody(req)) || '{}').token) || '').trim(); } catch (e) {}
        if (!token) return sendJSON(res, 400, { message: 'Missing token' });
        try {
          const up = await upstream('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', { headers: plexHeaders(ensurePlexClientId(), token) });
          if (up.status < 200 || up.status >= 300) return sendJSON(res, 502, { message: 'Plex returned HTTP ' + up.status });
          const arr = JSON.parse(up.body.toString('utf8'));
          const servers = (Array.isArray(arr) ? arr : [])
            .filter(d => String(d.provides || '').split(',').includes('server'))
            .map(d => ({
              name: d.name, product: d.product || 'Plex Media Server', owned: !!d.owned, token: d.accessToken || token,
              connections: (d.connections || []).map(c => ({ uri: c.uri, address: c.address, port: c.port, protocol: c.protocol, local: !!c.local, relay: !!c.relay }))
            }));
          return sendJSON(res, 200, { servers });
        } catch (e) { return sendJSON(res, 502, { message: 'Could not reach Plex: ' + e.message }); }
      }

      // ---- TV casting ----
      if (p === '/api/cast/session' && req.method === 'POST') {
        let body = {}; try { body = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        try { return sendJSON(res, 200, castSessionResponse(req, me, body)); }
        catch (e) { return sendJSON(res, 400, { message: e.message }); }
      }
      if (p === '/api/cast/devices' && req.method === 'GET') {
        const devices = await discoverDlnaDevices();
        return sendJSON(res, 200, { devices, googleCastRequiresHttps: true, castBaseUrl: castBaseUrl(req) });
      }
      if (p === '/api/cast/dlna/play' && req.method === 'POST') {
        let body = {}; try { body = JSON.parse((await readBody(req)) || '{}'); } catch (_) {}
        const token = String(body.token || ''), s = castTokenInfo(token);
        if (!s || s.user !== me.username) return sendJSON(res, 400, { message: 'Cast media session expired' });
        const mediaUrl = s.kind === 'hls'
          ? castBaseUrl(req) + '/api/cast/hls/' + token + '/index.m3u8'
          : castBaseUrl(req) + '/api/cast/media/' + token;
        const mime = s.kind === 'hls' ? 'application/x-mpegurl' : castMime(s.path);
        try { return sendJSON(res, 200, await dlnaPlay(body.deviceId, mediaUrl, body.title || s.title, mime)); }
        catch (e) { return sendJSON(res, 502, { message: e.message }); }
      }

      // ---- Library health (2.20): admins find and repair movies / episodes Plex can't play ----
      if (p === '/api/admin/health' || p.startsWith('/api/admin/health/')) {
        if ((await mediaHealth.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- Radarr / Sonarr / Lidarr backups and defragmenting (2.25) ----
      if (p === '/api/admin/arrcare' || p.startsWith('/api/admin/arrcare/')) {
        if ((await arrCare.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- Speed test of this server's connection (2.38) ----
      if (p === '/api/admin/speedtest' || p.startsWith('/api/admin/speedtest/')) {
        if ((await speedTest.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- Indexers of Radarr, Sonarr and Lidarr (2.36) ----
      if (p === '/api/admin/indexers' || p.startsWith('/api/admin/indexers/')) {
        if ((await arrIndexers.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- FTP server with TLS for the Downloads folder (2.35) ----
      if (p === '/api/admin/ftp' || p.startsWith('/api/admin/ftp/')) {
        if ((await ftpServer.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- Netflix's release list (2.34): add its titles to Radarr and Sonarr ----
      if (p === '/api/admin/netflix' || p.startsWith('/api/admin/netflix/')) {
        if ((await netflixTitles.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- Download guard (2.27): bad Radarr/Sonarr downloads in SABnzbd are removed ----
      if (p === '/api/admin/guard' || p.startsWith('/api/admin/guard/')) {
        if ((await downloadGuard.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- watch history (2.24): every play from Plex, MEDIARR's player and direct links ----
      if (p === '/api/history' || p.startsWith('/api/history/')) {
        if ((await watchHistory.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- Plex maintenance (2.21): database health, optimize, cleanups, performance settings ----
      if (p === '/api/admin/plexcare' || p.startsWith('/api/admin/plexcare/')) {
        if ((await plexCare.handle(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- direct movie and TV links (2.16): everyone manages their own keys; admins see and revoke all ----
      if (p === '/api/video/keys' || p.startsWith('/api/video/keys/') || p.startsWith('/api/video/convert/') || p === '/api/video/converted' || p.startsWith('/api/video/converted/')) {
        if ((await videoLinks.api(req, res, u, me)) !== false) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      // ---- WebDAV: browse a folder and download files (counts against the daily limit) ----
      if (p === '/api/webdav/list' && req.method === 'GET') return webdavList(u.searchParams.get('path') || '', res, me);
      // Any media activity keeps the session alive for another hour.
      if (p.startsWith('/api/webdav/') || p === '/api/streams') {
        const what = p.includes('/download') ? 'downloading' : p.includes('/hls') || p.includes('/stream') ? 'streaming' : '';
        keepSessionAlive(req, res, what || 'browsing');
        if (what) markMediaActivity(me, what, u.searchParams.get('path') || '');
      }
      // video player extras (2.14): chapters, next episode, seek previews, subtitles, Watch Together
      if (p.startsWith('/api/player/') || p === '/api/party' || p.startsWith('/api/party/')) {
        if (p === '/api/player/thumb' || p.startsWith('/api/party')) keepSessionAlive(req, res, 'streaming');
        if (await playerExtras.handle(req, res, u, me)) return;
        return sendJSON(res, 404, { message: 'Not found' });
      }
      if (p === '/api/webdav/stream' && req.method === 'GET') return webdavStream(u.searchParams.get('path') || '', req, res);
      if (p === '/api/webdav/playback-plan' && req.method === 'GET') return browserPlaybackPlan(u.searchParams.get('path') || '', res);
      if (p === '/api/webdav/tracks' && req.method === 'GET') return webdavTracks(u.searchParams.get('path') || '', res);
      if (p === '/api/webdav/subtitle' && req.method === 'GET') return webdavSubtitle(u.searchParams.get('path') || '', u.searchParams.get('sidx'), res);
      if (p === '/api/webdav/hls/start' && req.method === 'GET') return webdavHlsStart(u.searchParams.get('path') || '', { ac: u.searchParams.get('ac'), vc: u.searchParams.get('vc'), aidx: u.searchParams.get('aidx'), q: u.searchParams.get('q'), party: u.searchParams.get('party'), start: u.searchParams.get('start') }, res, req, me);
      if (p === '/api/webdav/hls/stop' && req.method === 'GET') return webdavHlsStop(u.searchParams.get('sid') || '', res);
      { const hm = p.match(/^\/api\/webdav\/hls\/([A-Za-z0-9]+)\/([A-Za-z0-9_.-]+)$/); if (hm && req.method === 'GET') return webdavHlsFile(hm[1], hm[2], res); }
      if (p === '/api/webdav/download' && (req.method === 'GET' || req.method === 'HEAD')) return webdavDownload(u.searchParams.get('path') || '', res, me, req.method === 'HEAD', req);

      // ---- admin: resource monitor (2.15) ----
      if (p === '/api/admin/monitor' && req.method === 'GET') { return sendJSON(res, 200, await systemMonitor.snapshot({ procs: u.searchParams.get('procs') || '' })); }

      // ---- admin: playback / transcode dashboard ----
      if (p === '/api/admin/transcodes' && req.method === 'GET') return sendJSON(res, 200, await transcodeDashboard());

      // ---- admin: user management ----
      if (p === '/api/admin/registrations' && req.method === 'GET') {
        const pending = pendingRegistrations().map(u => publicUser(u, true));
        return sendJSON(res, 200, { pending, count: pending.length });
      }
      if (p === '/api/admin/users' && req.method === 'GET') {
        const users = readUsers().users.slice().sort((a,b) => Number(userApproved(a)) - Number(userApproved(b)) || String(a.username).localeCompare(String(b.username)));
        return sendJSON(res, 200, { users: users.map(u => publicUser(u, true)), pending: users.filter(u => !userApproved(u)).length });
      }
      if (p === '/api/admin/users' && req.method === 'POST') {
        const { username, password, role, dailyLimit, canAdd } = JSON.parse(await readBody(req) || '{}');
        if (!username || !password) return sendJSON(res, 400, { message: 'Username and password required' });
        const data = readUsers();
        if (data.users.find(u => u.username.toLowerCase() === String(username).toLowerCase())) return sendJSON(res, 400, { message: 'That username already exists' });
        const { salt, hash } = (await hashPassword(password));
        const now = Date.now();
        const u = { username: String(username).trim(), role: role === 'admin' ? 'admin' : 'user', dailyLimit: Number(dailyLimit) >= 0 ? Number(dailyLimit) : 10, salt, hash, approved: true, registrationMethod: 'admin', createdAt: now, approvedAt: now, approvedBy: me.username };
        const ca = parseCanAdd(canAdd); if (ca && Object.keys(ca).length) u.canAdd = ca;
        data.users.push(u); writeUsers(data);
        return sendJSON(res, 200, publicUser(u, true));
      }
      if (p === '/api/admin/users' && req.method === 'PATCH') {
        const { username, dailyLimit, role, password, approved, canAdd } = JSON.parse(await readBody(req) || '{}');
        const data = readUsers();
        const u = data.users.find(x => x.username.toLowerCase() === String(username).toLowerCase());
        if (!u) return sendJSON(res, 404, { message: 'User not found' });
        if (dailyLimit != null && Number(dailyLimit) >= 0) u.dailyLimit = Number(dailyLimit);
        const ca = parseCanAdd(canAdd); if (ca) u.canAdd = Object.assign({}, u.canAdd || {}, ca);
        if (role === 'admin' || role === 'user') {
          if (u.role === 'admin' && role === 'user' && data.users.filter(x => x.role === 'admin').length <= 1)
            return sendJSON(res, 400, { message: "Can't demote the last admin" });
          u.role = role;
        }
        if (typeof approved === 'boolean') {
          if (u.role === 'admin' && !approved) return sendJSON(res, 400, { message: 'Admin accounts cannot be placed into pending state' });
          u.approved = approved;
          if (approved) { u.approvedAt = Date.now(); u.approvedBy = me.username; try { realtimePush('registration.approved', { username: u.username, approvedBy: me.username }); } catch (_) {} }
        }
        if (password) { const { salt, hash } = (await hashPassword(password)); u.salt = salt; u.hash = hash; }
        writeUsers(data);
        return sendJSON(res, 200, publicUser(u, true));
      }
      if (p === '/api/admin/users/delete' && req.method === 'POST') {
        const { username } = JSON.parse(await readBody(req) || '{}');
        const data = readUsers();
        const u = data.users.find(x => x.username.toLowerCase() === String(username).toLowerCase());
        if (!u) return sendJSON(res, 404, { message: 'User not found' });
        if (u.role === 'admin' && data.users.filter(x => x.role === 'admin').length <= 1) return sendJSON(res, 400, { message: "Can't remove the last admin" });
        if (u.username === me.username) return sendJSON(res, 400, { message: "You can't remove yourself" });
        data.users = data.users.filter(x => x !== u); writeUsers(data);
        try { store.musicKeys.removeForUser(u.username); } catch (_) {}
        videoLinks.removeForUser(u.username);
        try { musicNowForget(u.username); } catch (_) {}
        return sendJSON(res, 200, { ok: true });
      }
      if (p === '/api/admin/adds' && req.method === 'GET') {
        const limit = Math.min(1000, Number(u.searchParams.get('limit')) || 200);
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        const type = u.searchParams.get('type') || 'all';
        // full history from the database, not just the recent in-memory window
        return sendJSON(res, 200, store.activity.query({ q, type, limit }));
      }

      // any logged-in user can change their own password
      if (p === '/api/change-password' && req.method === 'POST') {
        const { currentPassword, newPassword } = JSON.parse(await readBody(req) || '{}');
        if (!me.hash) return sendJSON(res, 400, { message: 'This account uses Plex sign-in and does not have a MEDIARR password.' });
        if (!newPassword || String(newPassword).length < 4) return sendJSON(res, 400, { message: 'New password must be at least 4 characters' });
        if (!(await verifyPassword(currentPassword, me.salt, me.hash))) return sendJSON(res, 403, { message: 'Current password is incorrect' });
        const data = readUsers();
        const target = data.users.find(x => x.username.toLowerCase() === me.username.toLowerCase());
        const { salt, hash } = (await hashPassword(newPassword));
        target.salt = salt; target.hash = hash; writeUsers(data);
        return sendJSON(res, 200, { ok: true });
      }
    }

    // config
    if (p === '/api/config' && req.method === 'GET') {
      const out = sanitize(readConfig());
      const who = currentUser(req);
      if (!who || who.role !== 'admin') {
        // Regular users don't need saved maintenance commands, notification targets,
        // or the Docker allow-list.
        out.shell = { enabled: false, commands: [] };
        out.notify = { enabled: out.notify.enabled, targets: [], events: {} };
        out.dockerControl = { enabled: false, allowedContainers: [] };
        out.spotify = { configured: out.spotify.configured };
        out.music = { configured: out.music.configured };
      }
      return sendJSON(res, 200, out);
    }
    if (p === '/api/config' && req.method === 'POST') {
      const incoming = JSON.parse(await readBody(req) || '{}');
      const cur = readConfig();
      for (const svc of ['radarr', 'sonarr']) {
        const s = incoming[svc]; if (!s) continue;
        if (s.url != null)              cur[svc].url = normUrl(s.url);
        if (s.apiKey)                   cur[svc].apiKey = s.apiKey;        // only overwrite when non-empty
        if (s.qualityProfileId != null) cur[svc].qualityProfileId = s.qualityProfileId;
        if (s.rootFolderPath != null)   cur[svc].rootFolderPath = s.rootFolderPath;
      }
      if (incoming.lidarr) {
        const s = incoming.lidarr;
        cur.lidarr = Object.assign({}, DEFAULT_CONFIG.lidarr, cur.lidarr || {});
        if (s.url != null)               cur.lidarr.url = normUrl(s.url);
        if (s.apiKey)                    cur.lidarr.apiKey = String(s.apiKey).trim();   // only overwrite when non-empty
        if (s.qualityProfileId != null)  cur.lidarr.qualityProfileId = s.qualityProfileId;
        if (s.metadataProfileId != null) cur.lidarr.metadataProfileId = s.metadataProfileId;
        if (s.rootFolderPath != null)    cur.lidarr.rootFolderPath = s.rootFolderPath;
        if (s.monitor != null && LIDARR_MONITOR.includes(s.monitor)) cur.lidarr.monitor = s.monitor;
        invalidateLive('lidarr');
      }
      if (incoming.tmdb && incoming.tmdb.apiKey) cur.tmdb.apiKey = incoming.tmdb.apiKey;
      if (incoming.spotify) {
        const s = incoming.spotify;
        cur.spotify = Object.assign({}, DEFAULT_CONFIG.spotify, cur.spotify || {});
        if (s.clientId != null)    cur.spotify.clientId = String(s.clientId).trim();
        if (s.clientSecret)        cur.spotify.clientSecret = String(s.clientSecret).trim();   // only overwrite when non-empty
        if (s.redirectUri != null) {
          const r = String(s.redirectUri).trim();
          if (r && !/^https:\/\/[^\s]+$|^http:\/\/(127\.0\.0\.1|\[::1\])(:\d+)?\/[^\s]*$/.test(r))
            return sendJSON(res, 400, { message: 'Spotify only accepts an https:// redirect URI, or http://127.0.0.1:PORT/… (localhost is not allowed).' });
          cur.spotify.redirectUri = r;
        }
        memoClear('spotify:');
      }
      if (incoming.plex) {
        if (incoming.plex.url != null) cur.plex.url = normUrl(incoming.plex.url);
        if (incoming.plex.token)       cur.plex.token = incoming.plex.token;   // only overwrite when non-empty
      }
      if (incoming.playback) {
        cur.playback = Object.assign({}, DEFAULT_CONFIG.playback, cur.playback || {});
        if (incoming.playback.autoSelect != null) cur.playback.autoSelect = !!incoming.playback.autoSelect;
        if (incoming.playback.pathMappings != null) cur.playback.pathMappings = normalizePathMappings(incoming.playback.pathMappings);
      }
      if (incoming.realtime) {
        cur.realtime = Object.assign({}, DEFAULT_CONFIG.realtime, cur.realtime || {});
        if (incoming.realtime.setupComplete != null) cur.realtime.setupComplete = !!incoming.realtime.setupComplete;
      }
      if (incoming.webdav) {
        if (incoming.webdav.url != null)      cur.webdav.url = normUrl(incoming.webdav.url);
        if (incoming.webdav.username != null) cur.webdav.username = String(incoming.webdav.username).trim();
        if (incoming.webdav.password)         cur.webdav.password = incoming.webdav.password;   // only overwrite when non-empty
        if (incoming.webdav.folder != null)   cur.webdav.folder = String(incoming.webdav.folder).trim();
        if (incoming.webdav.source != null)   cur.webdav.source = (String(incoming.webdav.source) === 'local' ? 'local' : 'webdav');
        if (incoming.webdav.localPath != null) cur.webdav.localPath = String(incoming.webdav.localPath).trim();
        if (incoming.webdav.mode != null)     cur.webdav.mode = wmode(incoming.webdav.mode);
        if (incoming.webdav.transcode != null) cur.webdav.transcode = !!incoming.webdav.transcode;
        if (incoming.webdav.encSpeed != null && ['balanced', 'faster', 'fastest', 'quality'].includes(incoming.webdav.encSpeed)) cur.webdav.encSpeed = incoming.webdav.encSpeed;
        if (incoming.webdav.hwAccel != null && ['auto', 'off'].includes(incoming.webdav.hwAccel)) cur.webdav.hwAccel = incoming.webdav.hwAccel;
      }
      if (incoming.ui && incoming.ui.loginTheme && LOGIN_THEMES.includes(incoming.ui.loginTheme)) {
        cur.ui.loginTheme = incoming.ui.loginTheme;
      }
      if (incoming.donate) {
        if (incoming.donate.url != null) {
          const du = String(incoming.donate.url).trim();
          if (du === '' || /^https?:\/\//i.test(du)) cur.donate.url = du;   // must be an http(s) link (or cleared)
        }
        if (incoming.donate.label != null) cur.donate.label = String(incoming.donate.label).trim().slice(0, 40);
      }
      if (incoming.sab) {
        if (incoming.sab.url != null) cur.sab.url = String(incoming.sab.url).trim();
        if (incoming.sab.apiKey) cur.sab.apiKey = String(incoming.sab.apiKey).trim();   // blank keeps the stored key
      }
      if (incoming.dockerControl) {
        cur.dockerControl = Object.assign({}, DEFAULT_CONFIG.dockerControl, cur.dockerControl || {});
        if (incoming.dockerControl.enabled != null) cur.dockerControl.enabled = !!incoming.dockerControl.enabled;
        if (incoming.dockerControl.allowedContainers != null) cur.dockerControl.allowedContainers = normalizeDockerAllowed(incoming.dockerControl.allowedContainers);
      }
      if (incoming.update) {
        cur.update = Object.assign({}, DEFAULT_CONFIG.update, cur.update || {});
        if (incoming.update.enabled != null) cur.update.enabled = !!incoming.update.enabled;
        if (!UPDATE_REPO_ENV && incoming.update.repo != null) {
          const repo = normalizeUpdateRepo(incoming.update.repo);
          if (String(incoming.update.repo || '').trim() && !repo) return sendJSON(res, 400, { message: 'Update repository must look like owner/repository' });
          cur.update.repo = repo;
        }
      }
      if (incoming.backup) {
        if (incoming.backup.onChange != null) cur.backup.onChange = !!incoming.backup.onChange;
        if (incoming.backup.everyDays != null) { const d = Number(incoming.backup.everyDays); if (Number.isFinite(d)) cur.backup.everyDays = Math.min(365, Math.max(0, Math.round(d))); }
        if (incoming.backup.keep != null) { const k = Number(incoming.backup.keep); if (Number.isFinite(k)) cur.backup.keep = Math.min(200, Math.max(1, Math.round(k))); }
        setTimeout(scheduleBackups, 50);
      }
      if (incoming.rss) {
        if (incoming.rss.enabled != null) cur.rss.enabled = !!incoming.rss.enabled;
        if (incoming.rss.addMovies != null) cur.rss.addMovies = !!incoming.rss.addMovies;
        if (incoming.rss.addSeries != null) cur.rss.addSeries = !!incoming.rss.addSeries;
        if (incoming.rss.intervalMinutes != null) { const m = Number(incoming.rss.intervalMinutes); if (Number.isFinite(m)) cur.rss.intervalMinutes = Math.min(1440, Math.max(10, m)); }
        if (incoming.rss.maxPerRun != null) { const m = Number(incoming.rss.maxPerRun); if (Number.isFinite(m)) cur.rss.maxPerRun = Math.min(200, Math.max(1, m)); }
        if (incoming.rss.minYear != null) { const y = Number(incoming.rss.minYear); if (Number.isFinite(y)) cur.rss.minYear = (y >= 1900 && y <= 2100) ? y : 0; }
        if (incoming.rss.feeds != null) {
          const raw = Array.isArray(incoming.rss.feeds) ? incoming.rss.feeds : String(incoming.rss.feeds).split(/[\s,;]+/);
          cur.rss.feeds = raw.map(x => String(x).trim()).filter(x => /^https?:\/\//i.test(x)).slice(0, 30);
        }
        setTimeout(scheduleRss, 50);
      }
      if (incoming.videoLinks && typeof incoming.videoLinks === 'object') {
        cur.videoLinks = videoLinks.nextPolicy(videoLinks.policy(cur), incoming.videoLinks);
        // a shorter limit also shortens keys that already run longer
        videoLinks.capAll(cur.videoLinks.maxDays);
      }
      let musicFoldersChanged = false, musicOnlineChange = null;
      if (incoming.music) {
        const m = incoming.music;
        cur.music = Object.assign({}, DEFAULT_CONFIG.music, cur.music || {});
        if (m.folders != null) {
          const next = normalizeMusicFolders(m.folders);
          const bad = (Array.isArray(m.folders) ? m.folders : String(m.folders).split(/\r?\n/)).map(x => String(x || '').trim()).filter(x => x && !path.isAbsolute(x));
          if (bad.length) return sendJSON(res, 400, { message: 'Music folders must be full paths that start with / (for example /music). Not valid: ' + bad.slice(0, 3).join(', ') });
          musicFoldersChanged = JSON.stringify(next) !== JSON.stringify(normalizeMusicFolders(cur.music.folders));
          cur.music.folders = next;
        }
        if (m.scanIntervalHours != null) { const h = Number(m.scanIntervalHours); if (Number.isFinite(h)) cur.music.scanIntervalHours = Math.min(168, Math.max(0, Math.round(h))); }
        if (m.transcodeKbps != null && [128, 192, 256, 320].includes(Number(m.transcodeKbps))) cur.music.transcodeKbps = Number(m.transcodeKbps);
        if (m.links && typeof m.links === 'object') {
          const cur2 = musicLinksPolicy(cur), next = Object.assign({}, cur2);
          if (m.links.enabled != null) next.enabled = !!m.links.enabled;
          if (m.links.maxDays != null && LINK_MAX_DAYS.includes(Number(m.links.maxDays))) next.maxDays = Number(m.links.maxDays);
          if (m.links.defaultDays != null && [1, 7, 30, 90, 365, 0].includes(Number(m.links.defaultDays))) next.defaultDays = Number(m.links.defaultDays);
          cur.music.links = musicLinksPolicy({ music: { links: next } });
          // a shorter limit also shortens keys that already run longer
          if (cur.music.links.maxDays) try { store.musicKeys.capAll(Date.now() + cur.music.links.maxDays * 86400000); } catch (_) {}
        }
        if (m.lyrics && typeof m.lyrics === 'object') {
          const next = musicLyricsConfig(cur);
          for (const k of Object.keys(MUSIC_LYRICS_DEFAULTS)) if (m.lyrics[k] != null) next[k] = !!m.lyrics[k];
          cur.music.lyrics = next;
        }
        if (m.online && typeof m.online === 'object') {
          const before = musicOnlineConfig(cur), next = Object.assign({}, before);
          for (const k of Object.keys(MUSIC_ONLINE_DEFAULTS)) if (m.online[k] != null) next[k] = !!m.online[k];
          cur.music.online = next;
          // look up what's now possible: newly enabled sources retry unmatched albums; preferring online art fetches covers
          const turnedOn = k => next[k] && !before[k];
          musicOnlineChange = { refresh: JSON.stringify(before) !== JSON.stringify(next), mode: turnedOn('preferOnlineArt') ? 'art' : (turnedOn('enabled') || turnedOn('musicbrainz') || turnedOn('deezer')) ? 'retry' : null, stop: !next.enabled };
        }
        setTimeout(() => {
          musicLib.startSchedule(); if (musicFoldersChanged) musicLib.scheduleScan(1000, 'settings');
          if (musicOnlineChange) { if (musicOnlineChange.stop) musicMeta.stop(); if (musicOnlineChange.refresh) musicLib.metaChanged(); if (musicOnlineChange.mode && !musicFoldersChanged) musicLib.queueMeta(musicOnlineChange.mode); }
        }, 50);
      }
      if (incoming.plexBlock) {
        if (incoming.plexBlock.enabled != null) cur.plexBlock.enabled = !!incoming.plexBlock.enabled;
        if (incoming.plexBlock.message != null) cur.plexBlock.message = String(incoming.plexBlock.message).slice(0, 300);
        if (incoming.plexBlock.ips != null) {
          const raw = Array.isArray(incoming.plexBlock.ips) ? incoming.plexBlock.ips : String(incoming.plexBlock.ips).split(/[\s,;]+/);
          cur.plexBlock.ips = raw.map(x => String(x).trim()).filter(x => x && x.length < 64).slice(0, 500);
        }
      }
      if (incoming.libraryCache) {
        if (incoming.libraryCache.enabled != null) cur.libraryCache.enabled = !!incoming.libraryCache.enabled;
        if (incoming.libraryCache.intervalMinutes != null) {
          const mins = Number(incoming.libraryCache.intervalMinutes);
          if (Number.isFinite(mins)) cur.libraryCache.intervalMinutes = Math.min(10080, Math.max(60, mins));   // never below 60 min
        }
        setTimeout(scheduleLibScan, 50);   // apply the new interval immediately
      }
      if (incoming.autoAdd) {
        if (incoming.autoAdd.intervalMinutes != null) {
          const mins = Number(incoming.autoAdd.intervalMinutes);
          if (Number.isFinite(mins) && mins >= 0 && mins <= 1440) cur.autoAdd.intervalMinutes = mins;
        }
        if (incoming.autoAdd.minRuntime != null) {
          const mr = Number(incoming.autoAdd.minRuntime);
          if (Number.isFinite(mr) && mr >= 0 && mr <= 600) cur.autoAdd.minRuntime = mr;
        }
      }
      writeConfig(cur);
      return sendJSON(res, 200, sanitize(cur));
    }

    // test connection
    if (p === '/api/test' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const { svc, url, key } = body;
      try {
        if (svc === 'tmdb') return sendJSON(res, 200, await testTmdb(key));
        if (svc === 'plex') return sendJSON(res, 200, await testPlex(url, key));
        if (svc === 'spotify') return sendJSON(res, 200, await testSpotify(body.clientId, key));
        if (svc === 'sab') {
          const cur = readConfig().sab;
          const probeCfg = { url: url || cur.url, apiKey: body.key || cur.apiKey };
          if (!probeCfg.url) throw new Error('Enter the SABnzbd URL');
          if (!probeCfg.apiKey) throw new Error('Enter the SABnzbd API key');
          const probe = await sabCall('queue', '', probeCfg);
          if (!probe.ok) throw new Error(probe.message);
          const Q = (probe.data && probe.data.queue) || {};
          return sendJSON(res, 200, { name: 'SABnzbd', version: Q.version || '', queued: (Q.slots || []).length, speed: Q.speed ? Q.speed + 'B/s' : '0 B/s' });
        }
        if (svc === 'webdav') return sendJSON(res, 200, await testWebdav(url, body.username, body.password, body.folder, body.source, body.localPath));
        if (ARR_SERVICES.includes(svc)) return sendJSON(res, 200, await testService(svc, url, key));
        return sendJSON(res, 400, { message: 'bad service' });
      } catch (e) {
        const hint = /ECONNREFUSED|timed out|ENOTFOUND|EHOSTUNREACH/.test(e.message) ? ' (is the URL/port correct and the server running?)' : '';
        return sendJSON(res, 502, { message: e.message + hint });
      }
    }

    // health report
    if (p === '/api/health' && req.method === 'GET') {
      if (u.searchParams.get('refresh')) await runAllChecks();
      return sendJSON(res, 200, {
        services: healthState.services,
        events: healthState.events,
        monitored: monitoredTargets().map(t => t.name),
        intervalMs: HEALTH_INTERVAL_MS,
        now: Date.now()
      });
    }

    // plex now-streaming (privacy-trimmed server-side: 4-char user, no IP)
    // Admins additionally get the technical detail: transcode vs direct, bitrate, quality.
    if (p === '/api/streams' && req.method === 'GET') {
      const who = currentUser(req);                 // this route sits outside the authed block
      const isAdmin = !!(who && who.role === 'admin');
      const out = await plexSessions(isAdmin);
      out.admin = isAdmin;
      return sendJSON(res, 200, out);
    }

    // proxies
    if (p.startsWith('/api/radarr/'))   return proxyArr('radarr', p.slice('/api/radarr'.length) + u.search, req, res);
    if (p.startsWith('/api/sonarr/'))   return proxyArr('sonarr', p.slice('/api/sonarr'.length) + u.search, req, res);
    if (p.startsWith('/api/lidarr/'))   return proxyArr('lidarr', p.slice('/api/lidarr'.length) + u.search, req, res);
    if (p.startsWith('/api/cinemeta/')) return proxyCinemeta(p.slice('/api/cinemeta'.length) + u.search, res);
    if (p.startsWith('/api/tmdb/'))     return proxyTmdb(p.slice('/api/tmdb'.length) + u.search, res);
    if (p === '/api/imdb-ratings' && req.method === 'GET') {
      // ?ids=movie:603,tv:1399 (TMDB ids, up to 100) → { ratings: { 'movie:603': { imdb, rating } | null } }; null = couldn't look it up
      if (!readConfig().tmdb.apiKey) return sendJSON(res, 400, { message: 'TMDB is not configured yet' });
      const keys = [...new Set(String(u.searchParams.get('ids') || '').split(',').map(x => x.trim()).filter(x => /^(movie|tv):\d{1,9}$/.test(x)))].slice(0, 100);
      return sendJSON(res, 200, { ratings: await imdbRatings(keys) });
    }
    if (p.startsWith('/api/plex/')) {
      // Raw passthrough uses the server owner's Plex token, so it is admin-only.
      // Per-user Plex features use the dedicated /api/plex/* routes above.
      const who = currentUser(req);
      if (!who || who.role !== 'admin') return sendJSON(res, 403, { message: 'Admin only' });
      return proxyPlex(p.slice('/api/plex'.length) + u.search, res);
    }

    // other static assets under public/
    if (req.method === 'GET') return serveStatic(res, p.replace(/^\//, ''));

    res.writeHead(404); res.end('Not found');
  } catch (e) {
    sendJSON(res, 500, { message: e.message });
  }
});

// Save anything still batched in memory and close the database cleanly when
// Docker/systemd stops MEDIARR.
function flushPendingWrites () {
  try { if (_extDirty) { _extDirty = false; writeExtMap(); } } catch (e) {}
  try { keptMovies.flush(); } catch (e) {}
  try { store.close(); } catch (e) {}
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { flushPendingWrites(); process.exit(0); });

server.listen(PORT, HOST, () => {
  console.log('\n  MEDIARR running →  http://localhost:' + PORT + '\n');
  if (STORE_MIGRATION && STORE_MIGRATION.deleted && STORE_MIGRATION.deleted.length) {
    v2InboxPush({ event: 'system', level: 'info', title: 'History moved to the MEDIARR database',
      message: 'Activity, watch progress, notifications, error and health history now live in mediarr.db. A backup of the old files was saved as ' + STORE_MIGRATION.backup + '.' });
  } else if (STORE_MIGRATION && STORE_MIGRATION.error) {
    logError('migration', 'Moving history into mediarr.db failed; the old files were kept and it will retry on the next start', STORE_MIGRATION.error);
  } else if (STORE_MIGRATION && STORE_MIGRATION.imported && Object.keys(STORE_MIGRATION.imported).length && !STORE_MIGRATION.backup) {
    logError('migration', 'History was copied into mediarr.db, but the safety backup could not be written, so the old files were kept. It will retry on the next start.', 'check that the backups folder in the data directory is writable');
  }
  if (STORE_MIGRATION && STORE_MIGRATION.unreadable && STORE_MIGRATION.unreadable.length) {
    logError('migration', 'Could not read ' + STORE_MIGRATION.unreadable.join(', ') + '; left it in the data folder untouched', 'the file is not valid JSON');
  }
  console.log('  Config stored at:  ' + CONFIG_PATH);
  console.log('  Database at:       ' + store.file);
  console.log('  Stop with Ctrl+C\n');
  // music player: load the scanned library, then check the folders for changes
  try { musicLib.load(); musicLib.startSchedule(); musicLib.scheduleScan(15000, 'startup'); } catch (e) { console.error('  [music] ' + e.message); }
  // forget music link keys 30 days after they expire (until then they can still be extended)
  const prunePreviews = () => { playerExtras.prune().catch(() => {}); };
  setTimeout(prunePreviews, 60000).unref(); setInterval(prunePreviews, 86400000).unref();
  const pruneKeys = () => { try { store.musicKeys.prune(Date.now(), 30 * 86400000); } catch (_) {} videoLinks.prune(); };
  pruneKeys(); setInterval(pruneKeys, 86400000).unref();
  // background health monitoring: first run shortly after boot, then on an interval
  setTimeout(() => { runAllChecks().catch(() => {}); }, 2500);
  setInterval(() => { runAllChecks().catch(() => {}); }, HEALTH_INTERVAL_MS);
  const rt = setInterval(() => { if (realtimeClients.size) realtimePush('snapshot', realtimeSnapshot()); }, 5000);
  if (rt.unref) rt.unref();
});