'use strict';
/*
 * Watch history (v2.24), in the spirit of Tautulli: every play is saved in mediarr.db (table watch_history)
 * with who, what, when, how long, how far, whether it was direct play, direct stream or a transcode,
 * the IP address (LAN or remote) and the device.
 *
 * Sources:
 *   plex     Plex Media Server's live sessions, read every few seconds (/status/sessions)
 *   mediarr  MEDIARR's own player, from its progress reports (which say how it's playing)
 *   link     direct movie and TV links (who the link belongs to, the IP and device that opened it)
 *
 * A play is saved when it starts, updated while it runs and closed when it stops. Plays shorter than the
 * minimum (30 s) are dropped; a play that picks up again within a few minutes continues the same entry.
 * API: /api/history (admins).
 */

const DEFAULTS = { enabled: true, plex: true, mediarr: true, links: true, minSeconds: 30, watchedPercent: 85, keepDays: 0 };
const RESUME_MS = 10 * 60000;       // pick up a play again within this long → same entry
const MEDIARR_IDLE_MS = 90000;      // MEDIARR's player reports every 10 s (every 30 s while paused)
const LINK_IDLE_MS = 5 * 60000;     // players buffer ahead, so link plays go quiet for a while
const PLEX_MISSES = 2;              // gone from Plex's session list this many polls → stopped
const POLL_MS = Number(process.env.MEDIARR_HISTORY_POLL_MS) || 10000;
const RANK = { 'Direct play': 0, 'Direct stream': 1, 'Transcode': 2 };

/* device from a User-Agent, for MEDIARR's player and direct links */
function deviceFromUA (ua) {
  ua = String(ua || '');
  const apps = [[/VLC\/|LibVLC/i, 'VLC'], [/Infuse/i, 'Infuse'], [/Kodi\//i, 'Kodi'], [/MXPlayer|MX Player/i, 'MX Player'], [/\bmpv\b/i, 'mpv'], [/nPlayer/i, 'nPlayer'], [/Lavf\//i, 'ffmpeg'], [/AppleCoreMedia/i, 'Apple player'], [/ExoPlayer/i, 'Android player'], [/IINA/i, 'IINA'], [/PotPlayer/i, 'PotPlayer'], [/Plex/i, 'Plex'], [/curl\//i, 'curl'], [/Wget/i, 'wget']];
  let product = '';
  for (const [re, n] of apps) if (re.test(ua)) { product = n; break; }
  if (!product) {
    if (/Edg\//.test(ua)) product = 'Edge';
    else if (/OPR\/|Opera/.test(ua)) product = 'Opera';
    else if (/SamsungBrowser/.test(ua)) product = 'Samsung Internet';
    else if (/Firefox\//.test(ua)) product = 'Firefox';
    else if (/CriOS|Chrome\//.test(ua)) product = 'Chrome';
    else if (/Safari\//.test(ua)) product = 'Safari';
  }
  let platform = '';
  if (/iPhone/.test(ua)) platform = 'iPhone';
  else if (/iPad/.test(ua)) platform = 'iPad';
  else if (/Apple ?TV|tvOS/i.test(ua)) platform = 'Apple TV';
  else if (/Android/.test(ua)) platform = /Mobile/.test(ua) ? 'Android phone' : /TV|AFT|BRAVIA|SHIELD/i.test(ua) ? 'Android TV' : 'Android';
  else if (/Tizen/i.test(ua)) platform = 'Samsung TV';
  else if (/Web0S|webOS/i.test(ua)) platform = 'LG TV';
  else if (/Roku/i.test(ua)) platform = 'Roku';
  else if (/CrOS/.test(ua)) platform = 'ChromeOS';
  else if (/Windows/.test(ua)) platform = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) platform = 'macOS';
  else if (/Linux/.test(ua)) platform = 'Linux';
  const device = product && platform ? product + ' on ' + platform : (product || platform || 'Unknown device');
  return { device, platform, product: product || 'Unknown' };
}
const isPrivateIp = ip => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd|fe80:|localhost)/i.test(String(ip || ''));

function createWatchHistory (d) {
  const db = d.db;
  const q = {};
  const prep = (k, sql) => q[k] || (q[k] = db.prepare(sql));
  const cfg = () => Object.assign({}, DEFAULTS, d.readConfig().watchHistory || {});
  const live = new Map();   // key → { id, source, lastSeen, offset, duration, paused, pausedAt, pausedMs, decision, misses, row }

  /* ---------- rows ---------- */
  const COLS = ['source', 'session', 'username', 'user_id', 'media_type', 'title', 'show_title', 'season', 'episode', 'year', 'artist', 'album', 'rating_key', 'path', 'library', 'thumb', 'started', 'updated', 'stopped', 'paused_ms', 'duration_ms', 'position_ms', 'percent', 'completed', 'active', 'decision', 'video_decision', 'audio_decision', 'stream', 'ip', 'public_ip', 'location', 'device', 'platform', 'product', 'player_id', 'bandwidth_kbps', 'data'];
  const val = v => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : (v !== null && typeof v === 'object' ? JSON.stringify(v) : v));
  function insert (r) {
    const cols = COLS.filter(c => r[c] !== undefined);
    const st = db.prepare('INSERT INTO watch_history(' + cols.join(',') + ') VALUES(' + cols.map(() => '?').join(',') + ')');
    return Number(st.run(...cols.map(c => val(r[c]))).lastInsertRowid);
  }
  function update (id, r) {
    const cols = COLS.filter(c => r[c] !== undefined);
    if (!cols.length) return;
    db.prepare('UPDATE watch_history SET ' + cols.map(c => c + '=?').join(',') + ' WHERE id=?').run(...cols.map(c => val(r[c])), id);
  }
  const rowById = id => prep('byId', 'SELECT * FROM watch_history WHERE id=?').get(id);
  function out (r) {
    if (!r) return null;
    let stream = null; try { stream = r.stream ? JSON.parse(r.stream) : null; } catch (_) {}
    const end = r.active ? Date.now() : (r.stopped || r.updated || r.started);
    const watched = Math.max(0, end - r.started - (r.paused_ms || 0));
    return {
      id: r.id, source: r.source, username: r.username || '', mediaType: r.media_type || '', title: r.title || '', showTitle: r.show_title || '',
      season: r.season, episode: r.episode, year: r.year, artist: r.artist || '', album: r.album || '', ratingKey: r.rating_key || '', path: r.path || '', library: r.library || '',
      thumb: r.thumb || '', started: r.started, stopped: r.active ? null : (r.stopped || r.updated), pausedMs: r.paused_ms || 0, watchedMs: watched,
      durationMs: r.duration_ms || null, positionMs: r.position_ms || null, percent: r.percent, completed: !!r.completed, active: !!r.active,
      decision: r.decision || '', videoDecision: r.video_decision || '', audioDecision: r.audio_decision || '', stream,
      ip: r.ip || '', publicIp: r.public_ip || '', location: r.location || '', device: r.device || '', platform: r.platform || '', product: r.product || '', bandwidthKbps: r.bandwidth_kbps || null
    };
  }

  /* open a play, or continue one that stopped a moment ago (paused, buffered, app restarted) */
  function open (key, row, now) {
    const c = cfg();
    let prev = null;
    if (row.username && (row.rating_key || row.path)) {
      prev = prep('resume', "SELECT * FROM watch_history WHERE source=? AND username=? AND ifnull(rating_key,'')=? AND ifnull(path,'')=? AND active=0 AND completed=0 AND ifnull(stopped,updated)>? ORDER BY id DESC LIMIT 1")
        .get(row.source, row.username, row.rating_key || '', row.path || '', now - RESUME_MS);
      if (prev && row.position_ms != null && prev.position_ms != null && row.position_ms < prev.position_ms - 5 * 60000) prev = null;   // started over: a new play
    }
    let id, pausedMs = 0, started = now;
    if (prev) {
      id = prev.id; started = prev.started;
      pausedMs = (prev.paused_ms || 0) + Math.max(0, now - (prev.stopped || prev.updated || now));   // the gap counts as paused
      update(id, Object.assign({}, row, { started: undefined, active: 1, stopped: null, updated: now, paused_ms: pausedMs }));
    } else id = insert(Object.assign({ started: now, updated: now, active: 1, paused_ms: 0, percent: row.duration_ms && row.position_ms != null ? Math.min(100, Math.round(row.position_ms / row.duration_ms * 100)) : null }, row));
    const L = { id, source: row.source, started, lastSeen: now, offset: row.position_ms || 0, duration: row.duration_ms || 0, pausedMs, pausedAt: null, decision: row.decision || '', misses: 0 };
    live.set(key, L);
    return L;
  }
  function touch (key, L, now, row, paused) {
    if (paused) { if (!L.pausedAt) L.pausedAt = now; }
    else if (L.pausedAt) { L.pausedMs += now - L.pausedAt; L.pausedAt = null; }
    L.lastSeen = now; L.misses = 0;
    if (row.position_ms != null) L.offset = row.position_ms;
    if (row.duration_ms) L.duration = row.duration_ms;
    // a play that transcoded at any point counts as a transcode
    if (row.decision && (RANK[row.decision] || 0) < (RANK[L.decision] || 0)) { row = Object.assign({}, row); delete row.decision; delete row.video_decision; delete row.audio_decision; delete row.stream; }
    else if (row.decision) L.decision = row.decision;
    const pct = L.duration ? Math.min(100, Math.round(L.offset / L.duration * 100)) : null;
    update(L.id, Object.assign({}, row, { updated: now, paused_ms: L.pausedMs + (L.pausedAt ? now - L.pausedAt : 0), percent: pct }));
  }
  function close (key, L, when, ended) {
    live.delete(key);
    const c = cfg();
    const stop = when || L.lastSeen;
    const pausedMs = L.pausedMs + (L.pausedAt ? Math.max(0, stop - L.pausedAt) : 0);
    const pct = L.duration ? Math.min(100, Math.round((ended ? L.duration : L.offset) / L.duration * 100)) : null;
    const completed = ended || (pct != null && pct >= c.watchedPercent);
    const watched = Math.max(0, stop - L.started - pausedMs);
    if (watched < c.minSeconds * 1000 && !completed) { prep('del', 'DELETE FROM watch_history WHERE id=?').run(L.id); return; }
    update(L.id, { active: 0, stopped: stop, updated: stop, paused_ms: pausedMs, percent: pct, completed: completed ? 1 : 0, position_ms: ended && L.duration ? L.duration : L.offset });
  }

  /* ---------- Plex ---------- */
  let plexBusy = false;
  async function pollPlex () {
    const c = cfg(), pc = d.readConfig().plex || {};
    if (!c.enabled || !c.plex || !pc.url || !pc.token || plexBusy) return;
    plexBusy = true;
    try {
      let mc;
      try {
        const up = await d.upstream(d.normUrl(pc.url) + '/status/sessions', { headers: { 'X-Plex-Token': pc.token, Accept: 'application/json' }, timeout: 15000 });
        if (up.status >= 400) return;
        mc = (JSON.parse(up.body.toString('utf8') || '{}').MediaContainer) || {};
      } catch (_) { return; }   // Plex unreachable: leave plays open; they close once Plex answers again
      const now = Date.now(), seen = new Set();
      for (const s of (mc.Metadata || [])) {
        const sid = (s.Session && s.Session.id) || s.sessionKey; if (!sid) continue;
        const key = 'plex:' + sid + ':' + s.ratingKey;
        seen.add(key);
        const row = plexRow(s);
        const paused = (s.Player && s.Player.state) === 'paused';
        const L = live.get(key);
        if (L) touch(key, L, now, row, paused);
        else { const n = open(key, row, now); if (paused) n.pausedAt = now; }
      }
      for (const [key, L] of live) {
        if (L.source !== 'plex' || seen.has(key)) continue;
        if (++L.misses >= PLEX_MISSES) close(key, L, L.lastSeen + Math.min(POLL_MS, 10000) / 2);
      }
    } finally { plexBusy = false; }
  }
  function plexRow (s) {
    const P = s.Player || {}, S = s.Session || {}, U = s.User || {};
    const tech = d.sessionTech(s);
    const decision = /^Transcode/.test(tech.mode) ? 'Transcode' : /^Direct stream/.test(tech.mode) ? 'Direct stream' : 'Direct play';
    const type = s.type === 'track' ? 'track' : s.type === 'episode' ? 'episode' : s.type === 'movie' ? 'movie' : (s.type || 'video');
    const ip = P.address || '';
    const pub = P.remotePublicAddress && P.remotePublicAddress !== ip ? P.remotePublicAddress : '';
    const location = S.location || (P.local === true || P.local === 1 || P.local === '1' ? 'lan' : P.local === false || P.local === 0 || P.local === '0' ? 'wan' : (isPrivateIp(ip) ? 'lan' : 'wan'));
    return {
      source: 'plex', session: String(S.id || s.sessionKey || ''), username: U.title || 'Unknown', user_id: U.id != null ? String(U.id) : null,
      media_type: type, title: s.title || '', show_title: type === 'episode' ? (s.grandparentTitle || '') : null,
      season: type === 'episode' && s.parentIndex != null ? Number(s.parentIndex) : null, episode: type === 'episode' && s.index != null ? Number(s.index) : null,
      year: s.year ? Number(s.year) : null, artist: type === 'track' ? (s.originalTitle || s.grandparentTitle || '') : null, album: type === 'track' ? (s.parentTitle || '') : null,
      rating_key: s.ratingKey ? String(s.ratingKey) : null, library: s.librarySectionTitle || '',
      thumb: (type === 'episode' ? (s.grandparentThumb || s.parentThumb || s.thumb) : type === 'track' ? (s.parentThumb || s.thumb) : s.thumb) || '',
      duration_ms: Number(s.duration) || null, position_ms: s.viewOffset != null ? Number(s.viewOffset) : null,
      decision, video_decision: tech.videoDecision || '', audio_decision: tech.audioDecision || '',
      stream: { mode: tech.mode, container: tech.container, videoCodec: tech.videoCodec, audioCodec: tech.audioCodec, audioChannels: tech.audioChannels, resolution: tech.resolution, sourceKbps: tech.sourceBitrateKbps, streamKbps: tech.streamBitrateKbps, transcodeTo: tech.transcodeTo || '', transcodeSize: tech.transcodeSize || '', hw: tech.hwTranscode, speed: tech.speed, throttled: tech.throttled },
      ip, public_ip: pub, location, device: P.title || P.product || 'Unknown device', platform: [P.platform, P.platformVersion].filter(Boolean).join(' '), product: P.product || '', player_id: P.machineIdentifier || '',
      bandwidth_kbps: S.bandwidth ? Number(S.bandwidth) : null
    };
  }

  /* ---------- MEDIARR's own player ---------- */
  function fromPlayer (me, req, b) {
    const c = cfg();
    if (!c.enabled || !c.mediarr || !me || !b || !b.path) return;
    const now = Date.now();
    const key = 'mediarr:' + me.username + ':' + (b.playId ? String(b.playId).slice(0, 40) : b.path);
    const meta = b.meta || {};
    const st = b.stream || {};
    const engine = String(st.engine || '');
    const hls = String(st.hls || '');
    let decision = 'Direct play', vdec = 'direct play', adec = 'direct play';
    if (engine === 'live' || hls === 'transcode') { decision = 'Transcode'; vdec = 'transcode'; adec = 'transcode'; }
    else if (hls === 'remux-audio') { decision = 'Direct stream'; vdec = 'copy'; adec = 'transcode'; }
    else if (engine === 'hls' || hls === 'remux') { decision = 'Direct stream'; vdec = 'copy'; adec = 'copy'; }
    else if (engine === 'party') { decision = 'Direct stream'; vdec = 'copy'; }
    const ua = deviceFromUA(req.headers['user-agent']);
    const ip = d.clientIp(req);
    const ep = /S(\d{1,2})E(\d{1,3})/i.exec(b.path) || [];
    const name = (b.path.split('/').pop() || '').replace(/\.[^.]+$/, '');
    const type = meta.type === 'episode' || meta.mediaType === 'tv' || ep[1] ? 'episode' : meta.type === 'movie' || meta.mediaType === 'movie' || /(^|\/)movies?\//i.test(b.path) ? 'movie' : 'video';
    const row = {
      source: 'mediarr', session: b.playId ? String(b.playId).slice(0, 40) : null, username: me.username, media_type: type,
      title: String(meta.episodeTitle || b.title || name).slice(0, 300), show_title: type === 'episode' ? String(meta.showTitle || meta.seriesTitle || b.path.split('/').slice(-3, -2)[0] || '').slice(0, 300) : null,
      season: ep[1] ? Number(ep[1]) : (meta.season != null ? Number(meta.season) : null), episode: ep[2] ? Number(ep[2]) : (meta.episode != null ? Number(meta.episode) : null),
      year: meta.year ? Number(meta.year) : (/\((\d{4})\)/.exec(b.path) || [])[1] ? Number(/\((\d{4})\)/.exec(b.path)[1]) : null,
      path: String(b.path).slice(0, 1000), rating_key: meta.ratingKey ? String(meta.ratingKey) : null, thumb: meta.thumb ? String(meta.thumb).slice(0, 500) : '',
      duration_ms: Number(b.duration) > 0 ? Math.round(Number(b.duration) * 1000) : null, position_ms: Number(b.position) >= 0 ? Math.round(Number(b.position) * 1000) : null,
      decision, video_decision: vdec, audio_decision: adec,
      stream: { mode: decision === 'Transcode' ? (st.quality && st.quality !== 'orig' ? 'Transcode to ' + st.quality + 'p' : 'Transcode') : hls === 'remux-audio' ? 'Direct stream (audio converted' + (st.stereo ? ' to stereo' : '') + ')' : decision === 'Direct stream' ? 'Direct stream' : 'Direct play', engine, hls, quality: st.quality || '', stereo: !!st.stereo, party: engine === 'party' || !!st.party },
      ip, location: isPrivateIp(ip) ? 'lan' : 'wan', device: ua.device, platform: ua.platform, product: 'MEDIARR · ' + ua.product
    };
    const L = live.get(key);
    if (L) touch(key, L, now, row, !!b.paused);
    else { const n = open(key, row, now); if (b.paused) n.pausedAt = now; }
    if (b.ended) close(key, live.get(key), now, true);
  }

  /* ---------- direct links ---------- */
  function fromLink (k, rel, req, how) {
    const c = cfg();
    if (!c.enabled || !c.links || !k || !rel) return;
    if (req.method === 'HEAD') return;
    const now = Date.now();
    const ip = d.clientIp(req);
    const key = 'link:' + k.id + ':' + ip + ':' + rel;
    const L = live.get(key);
    if (L) { if (now - L.lastSeen > 5000) update(L.id, { updated: now }); L.lastSeen = now; L.misses = 0; return; }
    const ua = deviceFromUA(req.headers['user-agent']);
    const ep = /S(\d{1,2})E(\d{1,3})/i.exec(rel) || [];
    const name = (rel.split('/').pop() || '').replace(/\.[^.]+$/, '');
    const decision = how && how.convert ? (how.copy ? 'Direct stream' : 'Transcode') : how && how.transcode ? 'Transcode' : 'Direct play';
    open(key, {
      source: 'link', session: k.id, username: k.username, media_type: ep[1] ? 'episode' : (/(^|\/)movies?\//i.test(rel) ? 'movie' : 'video'),
      title: name, show_title: ep[1] ? (rel.split('/').slice(-3, -2)[0] || '') : null, season: ep[1] ? Number(ep[1]) : null, episode: ep[2] ? Number(ep[2]) : null,
      year: (/\((\d{4})\)/.exec(rel) || [])[1] ? Number(/\((\d{4})\)/.exec(rel)[1]) : null, path: rel,
      decision, video_decision: decision === 'Transcode' ? 'transcode' : decision === 'Direct stream' ? 'copy' : 'direct play', audio_decision: decision === 'Transcode' ? 'transcode' : decision === 'Direct stream' ? 'copy' : 'direct play',
      stream: { mode: how && how.convert ? (how.copy ? 'Direct stream: ' : 'Converted: ') + how.convert : how && how.transcode ? 'Transcode (live)' : 'Direct play (original file)', link: k.label || '' },
      ip, location: isPrivateIp(ip) ? 'lan' : 'wan', device: ua.device, platform: ua.platform, product: 'Direct link · ' + ua.product,
      data: { keyLabel: k.label || '' }
    }, now);
  }

  /* ---------- closing quiet plays, and housekeeping ---------- */
  function sweep () {
    const now = Date.now();
    for (const [key, L] of live) {
      if (L.source === 'mediarr' && now - L.lastSeen > MEDIARR_IDLE_MS) close(key, L, L.lastSeen);
      else if (L.source === 'link' && now - L.lastSeen > LINK_IDLE_MS) close(key, L, L.lastSeen);
    }
  }
  function prune () {
    const c = cfg();
    if (c.keepDays > 0) prep('prune', 'DELETE FROM watch_history WHERE active=0 AND started < ?').run(Date.now() - c.keepDays * 86400000);
  }
  // plays left open by a restart: close them where they were last seen
  try { prep('orphans', 'UPDATE watch_history SET active=0, stopped=ifnull(updated, started) WHERE active=1').run(); } catch (_) {}
  setInterval(() => { pollPlex().catch(() => {}); }, POLL_MS).unref();
  setTimeout(() => { pollPlex().catch(() => {}); }, 3000).unref();
  setInterval(sweep, 15000).unref();
  setInterval(prune, 6 * 3600000).unref();

  /* ---------- reading ---------- */
  function where (f) {
    const w = [], a = [];
    if (f.user) { w.push('username = ?'); a.push(f.user); }
    if (f.type === 'movie' || f.type === 'episode' || f.type === 'track') { w.push('media_type = ?'); a.push(f.type); }
    else if (f.type === 'video') { w.push("media_type IN ('movie','episode','video')"); }
    if (['plex', 'mediarr', 'link'].includes(f.source)) { w.push('source = ?'); a.push(f.source); }
    if (RANK[f.decision] != null) { w.push('decision = ?'); a.push(f.decision); }
    if (f.from) { w.push('started >= ?'); a.push(Number(f.from)); }
    if (f.to) { w.push('started < ?'); a.push(Number(f.to)); }
    if (f.q) { const s = '%' + String(f.q).toLowerCase().replace(/[%_]/g, x => '\\' + x) + '%'; w.push("(lower(ifnull(title,'')||' '||ifnull(show_title,'')||' '||ifnull(artist,'')||' '||ifnull(album,'')||' '||ifnull(username,'')||' '||ifnull(device,'')||' '||ifnull(ip,'')||' '||ifnull(platform,'')) LIKE ? ESCAPE '\\')"); a.push(s); }
    return { sql: w.length ? ' WHERE ' + w.join(' AND ') : '', args: a };
  }
  function list (f) {
    const W = where(f);
    const limit = Math.min(500, Math.max(1, Number(f.limit) || 50)), offset = Math.max(0, Number(f.offset) || 0);
    const total = db.prepare('SELECT count(*) n FROM watch_history' + W.sql).get(...W.args).n;
    const items = db.prepare('SELECT * FROM watch_history' + W.sql + ' ORDER BY started DESC, id DESC LIMIT ? OFFSET ?').all(...W.args, limit, offset).map(out);
    return { total, items, limit, offset };
  }
  function nowPlaying () {
    const ids = [...live.values()].map(L => L.id);
    if (!ids.length) return [];
    return db.prepare('SELECT * FROM watch_history WHERE id IN (' + ids.map(() => '?').join(',') + ') ORDER BY started DESC').all(...ids).map(r => {
      const o = out(r);
      const L = [...live.values()].find(x => x.id === r.id);
      o.state = L && L.pausedAt ? 'paused' : 'playing';
      return o;
    });
  }
  function stats (f) {
    const W = where(f);
    const watchExpr = 'max(0, ifnull(stopped, updated) - started - ifnull(paused_ms,0))';
    const tot = db.prepare('SELECT count(*) plays, sum(' + watchExpr + ') ms, count(DISTINCT username) users, sum(decision=\'Transcode\') tc, sum(decision=\'Direct stream\') ds, sum(decision=\'Direct play\') dp, sum(completed) done FROM watch_history' + W.sql).get(...W.args);
    const top = (col, extra, n) => db.prepare('SELECT ' + col + ' k, ' + (extra || "''") + ' x, count(*) plays, sum(' + watchExpr + ') ms FROM watch_history' + W.sql + (W.sql ? ' AND ' : ' WHERE ') + col + " IS NOT NULL AND " + col + " <> '' GROUP BY " + col + ' ORDER BY plays DESC, ms DESC LIMIT ?').all(...W.args, n || 8);
    const titleExpr = "CASE WHEN media_type='episode' AND ifnull(show_title,'')<>'' THEN show_title WHEN media_type='track' AND ifnull(artist,'')<>'' THEN artist ELSE title END";
    const days = db.prepare("SELECT CAST((started - ?) / 86400000 AS INTEGER) d, count(*) plays, sum(" + watchExpr + ") ms FROM watch_history" + W.sql + ' GROUP BY d ORDER BY d').all(dayStart(f.from || 0), ...W.args);
    return {
      plays: tot.plays || 0, watchMs: tot.ms || 0, users: tot.users || 0, completed: tot.done || 0,
      decisions: { 'Direct play': tot.dp || 0, 'Direct stream': tot.ds || 0, 'Transcode': tot.tc || 0 },
      topUsers: top('username', null, 8), topTitles: top(titleExpr, 'max(media_type)', 8), topPlatforms: top('platform', null, 8), topDevices: top('device', 'max(product)', 8),
      days, dayZero: dayStart(f.from || 0)
    };
  }
  const dayStart = t => { const x = new Date(Number(t) || 0); x.setHours(0, 0, 0, 0); return x.getTime(); };
  function users () { return prep('users', "SELECT username, count(*) plays, max(started) last FROM watch_history WHERE ifnull(username,'')<>'' GROUP BY username ORDER BY last DESC").all(); }

  /* ---------- importing Plex's own history (no IPs or stream details: Plex doesn't keep them) ---------- */
  async function importPlex () {
    const pc = d.readConfig().plex || {};
    if (!pc.url || !pc.token) throw new Error('Plex isn’t set up in MEDIARR');
    const base = d.normUrl(pc.url), H = { 'X-Plex-Token': pc.token, Accept: 'application/json' };
    const get = async p => { const up = await d.upstream(base + p, { headers: H, timeout: 60000 }); if (up.status >= 400) throw new Error('Plex answered HTTP ' + up.status); return (JSON.parse(up.body.toString('utf8') || '{}').MediaContainer) || {}; };
    const accounts = {}; try { for (const a of ((await get('/accounts')).Account || [])) accounts[String(a.id)] = a.name; } catch (_) {}
    const devices = {}; try { for (const x of ((await get('/devices')).Device || [])) devices[String(x.id)] = { name: x.name, platform: x.platform }; } catch (_) {}
    let added = 0, skipped = 0;
    const has = prep('impHas', "SELECT 1 FROM watch_history WHERE source='plex' AND rating_key=? AND user_id=? AND abs(ifnull(stopped, updated) - ?) < 3600000 LIMIT 1");
    for (let start = 0; start < 200000; start += 500) {
      const mc = await get('/status/sessions/history/all?sort=viewedAt:desc&X-Plex-Container-Start=' + start + '&X-Plex-Container-Size=500');
      const list = mc.Metadata || [];
      for (const h of list) {
        const at = Number(h.viewedAt) * 1000; if (!at) continue;
        const uid = h.accountID != null ? String(h.accountID) : '';
        // a play's "viewed at" is when it ended; Plex's history has no start or length, so the length is the item's
        if (has.get(String(h.ratingKey || ''), uid, at)) { skipped++; continue; }
        const type = h.type === 'track' ? 'track' : h.type === 'episode' ? 'episode' : h.type === 'movie' ? 'movie' : (h.type || 'video');
        const dev = devices[String(h.deviceID)] || {};
        const dur = Number(h.duration) || null;
        insert({ source: 'plex', username: accounts[uid] || (uid === '1' ? 'Owner' : 'User ' + uid), user_id: uid, media_type: type, title: h.title || '',
          show_title: type === 'episode' ? (h.grandparentTitle || '') : null, season: type === 'episode' && h.parentIndex != null ? Number(h.parentIndex) : null, episode: type === 'episode' && h.index != null ? Number(h.index) : null,
          year: h.originallyAvailableAt ? Number(String(h.originallyAvailableAt).slice(0, 4)) : null, artist: type === 'track' ? (h.grandparentTitle || '') : null, album: type === 'track' ? (h.parentTitle || '') : null,
          rating_key: h.ratingKey ? String(h.ratingKey) : null, library: '', thumb: (type === 'episode' ? h.grandparentThumb : type === 'track' ? h.parentThumb : h.thumb) || h.thumb || '',
          started: dur ? at - dur : at, updated: at, stopped: at, duration_ms: dur, position_ms: dur, percent: 100, completed: 1, active: 0,
          decision: null, device: dev.name || '', platform: dev.platform || '', product: '', data: { imported: true } });
        added++;
      }
      if (list.length < 500) break;
    }
    return { added, skipped };
  }

  /* ---------- CSV ---------- */
  function csv (f) {
    const rows = list(Object.assign({}, f, { limit: 500, offset: 0 }));
    const all = [];
    for (let off = 0; off < rows.total && off < 200000; off += 500) all.push(...list(Object.assign({}, f, { limit: 500, offset: off })).items);
    const esc = v => { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) || /^[=+\-@]/.test(v) ? '"' + v.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""') + '"' : v; };
    const iso = t => t ? new Date(t).toISOString() : '';
    const head = ['Started', 'Stopped', 'User', 'Type', 'Title', 'Show / artist', 'Season', 'Episode', 'Year', 'Watched (min)', 'Paused (min)', 'Progress %', 'Completed', 'Stream', 'Stream details', 'IP', 'Public IP', 'Location', 'Device', 'Platform', 'App', 'Source', 'Path'];
    const lines = [head.join(',')];
    for (const r of all) lines.push([iso(r.started), iso(r.stopped), r.username, r.mediaType, r.title, r.showTitle || r.artist, r.season, r.episode, r.year, Math.round(r.watchedMs / 60000), Math.round(r.pausedMs / 60000), r.percent, r.completed ? 'yes' : 'no', r.decision, r.stream && r.stream.mode, r.ip, r.publicIp, r.location, r.device, r.platform, r.product, r.source, r.path].map(esc).join(','));
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  /* ---------- API ---------- */
  async function handle (req, res, u, me) {
    const p = u.pathname;
    if (!me || me.role !== 'admin') return d.sendJSON(res, 403, { message: 'Admins only' });
    const f = Object.fromEntries(u.searchParams);
    try {
      if (p === '/api/history' && req.method === 'GET') return d.sendJSON(res, 200, Object.assign(list(f), { now: f.offset > 0 ? undefined : nowPlaying(), settings: cfg(), plex: !!(d.readConfig().plex || {}).token }));
      if (p === '/api/history/stats' && req.method === 'GET') return d.sendJSON(res, 200, stats(f));
      if (p === '/api/history/users' && req.method === 'GET') return d.sendJSON(res, 200, { users: users() });
      if (p === '/api/history/export.csv' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="mediarr-watch-history-' + new Date().toISOString().slice(0, 10) + '.csv"', 'Cache-Control': 'no-store' });
        return res.end(csv(f));
      }
      const m = p.match(/^\/api\/history\/(\d+)$/);
      if (m && req.method === 'GET') { const r = out(rowById(Number(m[1]))); return r ? d.sendJSON(res, 200, r) : d.sendJSON(res, 404, { message: 'Not found' }); }
      if (m && req.method === 'DELETE') {
        for (const [k, L] of live) if (L.id === Number(m[1])) live.delete(k);
        prep('del', 'DELETE FROM watch_history WHERE id=?').run(Number(m[1]));
        return d.sendJSON(res, 200, { ok: true });
      }
      if (req.method !== 'POST') return false;
      let b = {}; try { b = JSON.parse((await d.readBody(req)) || '{}'); } catch (_) {}
      if (p === '/api/history/settings') {
        const c = d.readConfig(), cur = Object.assign({}, DEFAULTS, c.watchHistory || {});
        for (const k of ['enabled', 'plex', 'mediarr', 'links']) if (b[k] != null) cur[k] = !!b[k];
        if (b.minSeconds != null && [0, 10, 30, 60, 120, 300].includes(Number(b.minSeconds))) cur.minSeconds = Number(b.minSeconds);
        if (b.watchedPercent != null && Number(b.watchedPercent) >= 50 && Number(b.watchedPercent) <= 100) cur.watchedPercent = Math.round(Number(b.watchedPercent));
        if (b.keepDays != null && [0, 30, 90, 180, 365, 730].includes(Number(b.keepDays))) cur.keepDays = Number(b.keepDays);
        c.watchHistory = cur; d.writeConfig(c); prune();
        return d.sendJSON(res, 200, { ok: true, settings: cur });
      }
      if (p === '/api/history/purge') {
        const before = Number(b.before) || 0;
        const r = before ? prep('purgeB', 'DELETE FROM watch_history WHERE active=0 AND started < ?').run(before) : prep('purgeA', 'DELETE FROM watch_history WHERE active=0').run();
        return d.sendJSON(res, 200, { ok: true, removed: Number(r.changes) || 0 });
      }
      if (p === '/api/history/import-plex') return d.sendJSON(res, 200, Object.assign({ ok: true }, await importPlex()));
      return false;
    } catch (e) { return d.sendJSON(res, e.status || 400, { message: e.message }); }
  }

  return { handle, fromPlayer, fromLink, pollPlex, sweep, nowPlaying, deviceFromUA, _live: live };
}

module.exports = { createWatchHistory, deviceFromUA, DEFAULTS };
