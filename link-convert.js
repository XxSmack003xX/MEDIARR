'use strict';
/*
 * Converted direct links (v2.23): a movie or TV link can be shared as MP4 (H.264, H.265 or AV1),
 * WebM (VP9) or MKV (H.264, every audio and subtitle track), with a resolution, quality and audio setting.
 *
 * The settings travel in the link as ?c=<settings>.<signature>. The signature is made with a secret only
 * this server knows, so someone the link was shared with can't change it and make the server convert
 * other versions.
 *
 * Each file is converted once, in the background, into <data>/converted/. While that runs the link
 * already plays: it streams the conversion as it's written (no seeking yet). Once done, the link serves
 * the finished file, seekable and downloadable. Copies nobody has used for a while, and anything over the
 * size limit (least recently used first), are removed.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { EventEmitter } = require('events');

/* id → what it makes. `enc` must all be in ffmpeg for the format to be offered. */
const FORMATS = {
  'mp4-h264': { label: 'MP4 · H.264', hint: 'Plays everywhere: browsers, phones, TVs, every player', ext: 'mp4', mime: 'video/mp4', v: 'h264', a: 'aac', enc: ['libx264', 'aac'] },
  'mp4-hevc': { label: 'MP4 · H.265 (HEVC)', hint: 'About half the size of H.264. Apple devices, newer TVs, VLC, Infuse', ext: 'mp4', mime: 'video/mp4', v: 'hevc', a: 'aac', enc: ['libx265', 'aac'] },
  'mp4-av1': { label: 'MP4 · AV1', hint: 'Smallest files. Newer browsers, phones and TVs', ext: 'mp4', mime: 'video/mp4', v: 'av1', a: 'aac', enc: ['libsvtav1', 'aac'] },
  'webm-vp9': { label: 'WebM · VP9', hint: 'Open format for browsers (Chrome, Firefox, Edge) and Android', ext: 'webm', mime: 'video/webm', v: 'vp9', a: 'opus', enc: ['libvpx-vp9', 'libopus'] },
  'mkv-h264': { label: 'MKV · H.264, all tracks', hint: 'Keeps every audio language and subtitle. VLC, Kodi, Infuse, Plex', ext: 'mkv', mime: 'video/x-matroska', v: 'h264', a: 'aac', enc: ['libx264', 'aac'], allTracks: true }
};
const RES = { src: 0, '2160': 2160, '1440': 1440, '1080': 1080, '720': 720, '480': 480 };
const QUALITY = { h: 'High', b: 'Balanced', s: 'Small file' };
const AUDIO = { st: 'Stereo', sur: 'Keep surround (up to 5.1)' };
const CRF = { h264: { h: 19, b: 23, s: 28 }, hevc: { h: 21, b: 25, s: 30 }, av1: { h: 26, b: 32, s: 40 }, vp9: { h: 28, b: 34, s: 40 } };
const DEFAULT = { f: 'mp4-h264', r: '1080', q: 'b', a: 'st' };
const ACTIVE = ['queued', 'converting', 'finishing'];
const KEEP_FAILED_MS = 10 * 60000;

function createLinkConvert (d) {
  const DIR = path.join(d.dataDir, 'converted');
  try { fs.mkdirSync(DIR, { recursive: true }); } catch (_) {}
  const INDEX = path.join(DIR, 'index.json');
  const SECRET = (() => {
    const f = path.join(d.dataDir, '.link-secret');
    try { const s = fs.readFileSync(f, 'utf8').trim(); if (s.length >= 32) return s; } catch (_) {}
    const s = crypto.randomBytes(32).toString('hex');
    try { fs.writeFileSync(f, s, { mode: 0o600 }); } catch (_) {}
    return s;
  })();
  const ENCODERS = (() => {
    const ff = d.ffmpeg(); if (!ff) return new Set();
    try { const r = spawnSync(ff, ['-hide_banner', '-encoders'], { timeout: 10000 }); return new Set(String(r.stdout || '').split('\n').map(l => (l.trim().split(/\s+/)[1] || ''))); } catch (_) { return new Set(); }
  })();
  const FILTERS = (() => {
    const ff = d.ffmpeg(); if (!ff) return new Set();
    try { const r = spawnSync(ff, ['-hide_banner', '-filters'], { timeout: 10000 }); return new Set(String(r.stdout || '').split('\n').map(l => (l.trim().split(/\s+/)[1] || ''))); } catch (_) { return new Set(); }
  })();
  const CAN_TONEMAP = FILTERS.has('zscale') && FILTERS.has('tonemap');
  const formatOk = id => !!FORMATS[id] && !!d.ffmpeg() && FORMATS[id].enc.every(e => ENCODERS.has(e));
  const MAX_JOBS = Math.max(1, Number(process.env.MEDIARR_CONVERT_JOBS) || 1);

  /* ---------- settings in the link ---------- */
  function normalize (o) {
    o = o || {};
    return { f: FORMATS[o.f] ? o.f : DEFAULT.f, r: RES[o.r] != null ? String(o.r) : DEFAULT.r, q: QUALITY[o.q] ? o.q : DEFAULT.q, a: AUDIO[o.a] ? o.a : DEFAULT.a };
  }
  const codeOf = s => [s.f, s.r, s.q, s.a].join('.');
  const sigOf = (keyId, code) => crypto.createHmac('sha256', SECRET).update(keyId + '|' + code).digest('hex').slice(0, 16);
  function sign (keyId, settings) { const s = normalize(settings); const c = codeOf(s); return c + '.' + sigOf(keyId, c); }
  function parse (keyId, c) {
    const m = String(c || '').match(/^([a-z0-9-]+)\.(src|\d{3,4})\.([hbs])\.(st|sur)\.([a-f0-9]{16})$/);
    if (!m) return null;
    const code = m.slice(1, 5).join('.');
    const want = sigOf(keyId, code);
    if (!crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[5]))) return null;
    if (!FORMATS[m[1]] || RES[m[2]] == null) return null;
    return { f: m[1], r: m[2], q: m[3], a: m[4] };
  }
  function describe (s) {
    const F = FORMATS[s.f];
    return F.label + ' · ' + (s.r === 'src' ? 'original size' : s.r + 'p') + ' · ' + QUALITY[s.q].toLowerCase() + ' · ' + (s.a === 'st' ? 'stereo' : 'surround');
  }
  function options () {
    return {
      formats: Object.entries(FORMATS).filter(([id]) => formatOk(id)).map(([id, f]) => ({ id, label: f.label, hint: f.hint, ext: f.ext })),
      res: Object.keys(RES).sort((a, b) => (a === 'src' ? -1 : b === 'src' ? 1 : RES[b] - RES[a])).map(id => ({ id, label: id === 'src' ? 'Same as the original' : id + 'p' + (id === '2160' ? ' (4K)' : '') })),
      quality: Object.entries(QUALITY).map(([id, label]) => ({ id, label })),
      audio: Object.entries(AUDIO).map(([id, label]) => ({ id, label })),
      default: DEFAULT, ffmpeg: !!d.ffmpeg(), hdrToSdr: CAN_TONEMAP
    };
  }

  /* ---------- the cache ---------- */
  let idx = {};
  try { idx = JSON.parse(fs.readFileSync(INDEX, 'utf8')) || {}; } catch (_) { idx = {}; }
  for (const e of Object.values(idx)) {   // restarted mid-conversion: start over when next asked for
    if (ACTIVE.includes(e.status)) { e.status = 'gone'; try { fs.rmSync(partOf(e), { force: true }); } catch (_) {} }
    if (e.status === 'ready' && !fs.existsSync(fileOf(e))) e.status = 'gone';
  }
  let saveT = null;
  function save (now) {
    const w = () => { saveT = null; try { fs.writeFileSync(INDEX + '.tmp', JSON.stringify(idx)); fs.renameSync(INDEX + '.tmp', INDEX); } catch (e) { d.log('converted links: ' + e.message); } };
    if (now) { clearTimeout(saveT); return w(); }
    if (!saveT) saveT = setTimeout(w, 2000);
  }
  function fileOf (e) { return path.join(DIR, e.id + '.' + FORMATS[e.set.f].ext); }
  function partOf (e) { return path.join(DIR, e.id + '.part'); }
  const live = new Map();   // id → { ev: EventEmitter, ff, written }
  const queue = [];

  async function sourceStamp (rel) {
    if (!d.isLocalSource()) return '';
    try { const s = await fs.promises.stat(d.localTarget(rel)); return s.size + ':' + Math.round(s.mtimeMs); } catch (_) { return null; }
  }
  const idFor = (rel, s, stamp) => crypto.createHash('sha1').update(rel + '\0' + codeOf(s) + '\0' + (stamp || '')).digest('hex').slice(0, 24);

  /** the conversion of `rel` with settings `s`: starts it if needed. */
  async function ensure (rel, s, why) {
    const stamp = await sourceStamp(rel);
    if (stamp === null) { const e = new Error('That file isn’t there any more'); e.status = 404; throw e; }
    const id = idFor(rel, s, stamp);
    let e = idx[id];
    const now = Date.now();
    if (e && e.status === 'ready' && fs.existsSync(fileOf(e))) { e.lastUsed = now; save(); return e; }
    if (e && ACTIVE.includes(e.status)) { e.lastUsed = now; if (why === 'play' && e.status === 'queued') startSoon(e, true); return e; }
    if (e && e.status === 'failed' && now - (e.failedAt || 0) < KEEP_FAILED_MS) return e;
    e = idx[id] = { id, rel, set: s, status: 'queued', progress: 0, created: now, lastUsed: now, why: why || 'prepare', bytes: 0, error: '' };
    save();
    startSoon(e, why === 'play');
    return e;
  }
  const running = () => [...live.values()].length;
  function startSoon (e, urgent) {
    if (!queue.includes(e.id)) { if (urgent) queue.unshift(e.id); else queue.push(e.id); }
    else if (urgent) { queue.splice(queue.indexOf(e.id), 1); queue.unshift(e.id); }
    pump(urgent);
  }
  function pump (urgent) {
    while (queue.length && (running() < MAX_JOBS || (urgent && running() < MAX_JOBS + 1))) {
      const e = idx[queue.shift()];
      if (!e || e.status !== 'queued') continue;
      run(e).catch(err => fail(e, err.message));
      urgent = false;
    }
  }
  function fail (e, msg) {
    e.status = 'failed'; e.error = String(msg || 'Conversion failed').slice(0, 300); e.failedAt = Date.now();
    const L = live.get(e.id); if (L) { L.ev.emit('end'); live.delete(e.id); }
    try { fs.rmSync(partOf(e), { force: true }); } catch (_) {}
    save(true); d.log('converted links: ' + e.rel + ': ' + e.error);
    pump();
  }

  /* what's in the source: duration, video size, HDR, audio tracks */
  function probe (input) {
    return new Promise(resolve => {
      const fp = d.ffprobe(); if (!fp) return resolve(null);
      let out = '';
      let p; try { p = spawn(fp, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input]); } catch (_) { return resolve(null); }
      const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 60000);
      p.stdout.on('data', c => { out += c; });
      p.on('error', () => { clearTimeout(t); resolve(null); });
      p.on('close', () => { clearTimeout(t); try { resolve(JSON.parse(out)); } catch (_) { resolve(null); } });
    });
  }
  function plan (info, s) {
    const F = FORMATS[s.f], streams = (info && info.streams) || [];
    const vs = streams.find(x => x.codec_type === 'video' && !(x.disposition && x.disposition.attached_pic));
    const auds = streams.filter(x => x.codec_type === 'audio');
    const firstAudio = auds.find(x => x.disposition && x.disposition.default) || auds[0];
    const hdr = !!(vs && /smpte2084|arib-std-b67/.test(vs.color_transfer || ''));
    const tenBit = !!(vs && /10|12/.test(vs.pix_fmt || ''));
    const h = vs ? Number(vs.height) || 0 : 0;
    const target = RES[s.r] || 0;
    const scale = target && h > target;
    const dur = Number((info && info.format && info.format.duration) || (vs && vs.duration) || 0);
    const vcodec = vs ? String(vs.codec_name || '') : '';
    const copyVideo = !!vs && vcodec === F.v && !scale && s.q !== 's' && !hdr && !(F.v === 'h264' && tenBit) && !(F.ext === 'mp4' && F.v === 'hevc' && tenBit);
    return { vs, auds, firstAudio, hdr, h, scale, target, dur, copyVideo, vcodec };
  }
  function args (input, s, P, speed) {
    const F = FORMATS[s.f];
    const a = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:3', '-i', input, '-map', '0:V:0?'];
    if (F.allTracks) a.push('-map', '0:a?', '-map', '0:s?'); else if (P.firstAudio) a.push('-map', '0:' + P.firstAudio.index); else a.push('-map', '0:a:0?');
    if (P.copyVideo) { a.push('-c:v', 'copy'); if (F.v === 'hevc' && F.ext === 'mp4') a.push('-tag:v', 'hvc1'); }
    else {
      const vf = [];
      if (P.hdr && CAN_TONEMAP) vf.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
      if (P.scale) vf.push('scale=-2:' + P.target + ':flags=lanczos');
      vf.push('format=yuv420p');
      a.push('-vf', vf.join(','));
      const crf = String(CRF[F.v][s.q]);
      const preset = { veryfast: 'veryfast', superfast: 'superfast', ultrafast: 'ultrafast', fast: 'fast' }[speed] || 'veryfast';
      if (F.v === 'h264') a.push('-c:v', 'libx264', '-preset', preset, '-crf', crf, '-profile:v', 'high');
      else if (F.v === 'hevc') a.push('-c:v', 'libx265', '-preset', preset, '-crf', crf, '-x265-params', 'log-level=error', '-tag:v', 'hvc1');
      else if (F.v === 'av1') a.push('-c:v', 'libsvtav1', '-preset', String({ fast: 6, veryfast: 8, superfast: 10, ultrafast: 12 }[preset] || 8), '-crf', crf);
      else if (F.v === 'vp9') a.push('-c:v', 'libvpx-vp9', '-crf', crf, '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', String({ fast: 2, veryfast: 4, superfast: 5, ultrafast: 8 }[preset] || 4));
      a.push('-g', '96');
    }
    // audio: copy when it already fits, otherwise AAC/Opus in stereo or up to 5.1
    // (per track, and never more channels than the track has)
    const tracks = F.allTracks ? P.auds : [P.firstAudio || { channels: 2 }];
    tracks.forEach((t, i) => {
      const ac = Number(t.channels) || 2;
      const ch = s.a === 'st' ? Math.min(2, ac) : Math.min(6, ac);
      const sel = ':a:' + i;
      if (t.codec_name === F.a && ac <= ch) { a.push('-c' + sel, 'copy'); return; }
      if (F.a === 'opus') { a.push('-c' + sel, 'libopus', '-b' + sel, ch > 2 ? '256k' : ch === 1 ? '64k' : '128k', '-ac' + sel, String(ch)); if (ch > 2) a.push('-mapping_family' + sel, '1'); }
      else a.push('-c' + sel, 'aac', '-b' + sel, ch > 2 ? '384k' : ch === 1 ? '96k' : '192k', '-ac' + sel, String(ch));
    });
    if (F.allTracks) a.push('-c:s', 'copy');
    a.push('-max_muxing_queue_size', '4096');
    // written to a pipe, so every container comes out streamable while it's being made
    if (F.ext === 'mp4') a.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4');
    else a.push('-f', F.ext === 'webm' ? 'webm' : 'matroska');
    a.push('pipe:1');
    return a;
  }
  async function run (e) {
    const input = d.mediaInput(e.rel);
    if (!input) throw new Error('Can’t open that file');
    e.status = 'converting'; e.startedAt = Date.now(); e.progress = 0; e.bytes = 0; e.error = '';
    const L = { ev: new EventEmitter(), ff: null, written: 0 };
    L.ev.setMaxListeners(100);
    live.set(e.id, L);
    save(true);
    const info = await probe(input);
    const P = plan(info, e.set);
    e.duration = P.dur || 0; e.copyVideo = P.copyVideo; e.hdr = P.hdr;
    const ff = spawn(d.ffmpeg(), args(input, e.set, P, d.encSpeed()), { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
    L.ff = ff;
    const out = fs.createWriteStream(partOf(e));
    let err = '';
    ff.stderr.on('data', c => { err = (err + c).slice(-3000); });
    let pbuf = '';
    ff.stdio[3].on('data', c => {
      pbuf += c; let i;
      while ((i = pbuf.indexOf('\n')) >= 0) {
        const line = pbuf.slice(0, i); pbuf = pbuf.slice(i + 1);
        const m = line.match(/^out_time_(?:us|ms)=(\d+)/);
        if (m && e.duration) { e.progress = Math.min(0.995, Number(m[1]) / 1e6 / e.duration); e.at = Date.now(); }
      }
    });
    ff.stdout.on('data', c => {
      if (!out.write(c)) { ff.stdout.pause(); out.once('drain', () => ff.stdout.resume()); }
      L.written += c.length; e.bytes = L.written;
    });
    out.on('drain', () => {});
    // tell readers how much is on disk (after it's flushed)
    const tick = setInterval(() => L.ev.emit('data', out.bytesWritten), 300);
    const code = await new Promise(r => { ff.on('close', r); ff.on('error', () => r(-1)); });
    clearInterval(tick);
    await new Promise(r => out.end(r));
    L.ev.emit('data', out.bytesWritten);
    if (e.status !== 'converting') return;   // cancelled
    if (code !== 0) return fail(e, (err.trim().split('\n').pop() || 'ffmpeg stopped (' + code + ')'));
    // tidy up: a normal, seekable file (MP4 with its index at the front)
    e.status = 'finishing'; e.progress = 1; save(true);
    L.ev.emit('finishing');
    const fin = fileOf(e) + '.tmp';
    const ra = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', partOf(e), '-map', '0', '-c', 'copy'];
    if (FORMATS[e.set.f].ext === 'mp4') ra.push('-movflags', '+faststart', '-f', 'mp4'); else ra.push('-f', FORMATS[e.set.f].ext === 'webm' ? 'webm' : 'matroska');
    ra.push('-y', fin);
    const rc = await new Promise(r => { let p; try { p = spawn(d.ffmpeg(), ra, { stdio: 'ignore' }); } catch (_) { return r(-1); } p.on('close', r); p.on('error', () => r(-1)); });
    if (rc !== 0) { try { fs.rmSync(fin, { force: true }); } catch (_) {} return fail(e, 'Couldn’t finish the converted file'); }
    fs.renameSync(fin, fileOf(e));
    try { e.bytes = fs.statSync(fileOf(e)).size; } catch (_) {}
    e.status = 'ready'; e.readyAt = Date.now();
    try { fs.rmSync(partOf(e), { force: true }); } catch (_) {}   // readers still holding it open keep reading
    L.ev.emit('end');
    live.delete(e.id);
    save(true);
    d.log('converted links: ready ' + e.rel + ' (' + describe(e.set) + ', ' + Math.round(e.bytes / 1048576) + ' MB in ' + Math.round((e.readyAt - e.startedAt) / 1000) + ' s)');
    trim();
    pump();
  }

  /* ---------- serving ---------- */
  function outName (rel, s) { return (rel.split('/').pop() || 'video').replace(/\.[^.]+$/, '') + '.' + FORMATS[s.f].ext; }
  async function serve (rel, s, req, res, dispoFor) {
    let e;
    try { e = await ensure(rel, s, 'play'); }
    catch (err) { res.writeHead(err.status || 500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(err.message + '\n'); }
    const F = FORMATS[s.f];
    res.setHeader('Content-Disposition', dispoFor(outName(rel, s)));
    res.setHeader('Cache-Control', 'no-store');
    if (e.status === 'failed') { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('This video couldn’t be converted: ' + e.error + '\n'); }
    if (e.status === 'ready') return serveFile(fileOf(e), F.mime, req, res);
    // still converting: stream what's being written, from the start (no seeking yet)
    res.writeHead(200, { 'Content-Type': F.mime, 'Accept-Ranges': 'none', 'X-Mediarr-Conversion': e.status });
    if (req.method === 'HEAD') return res.end();
    await waitFor(e, () => fs.existsSync(partOf(e)) || e.status === 'ready' || e.status === 'failed', 120000);
    if (e.status === 'ready' && !fs.existsSync(partOf(e))) return pipeFile(fileOf(e), res);
    if (e.status === 'failed' || !fs.existsSync(partOf(e))) return res.end();
    return tail(e, res);
  }
  function waitFor (e, ok, ms) {
    return new Promise(resolve => {
      if (ok()) return resolve(true);
      const t0 = Date.now();
      const iv = setInterval(() => { if (ok() || Date.now() - t0 > ms) { clearInterval(iv); resolve(ok()); } }, 250);
    });
  }
  function tail (e, res) {
    let fd; try { fd = fs.openSync(partOf(e), 'r'); } catch (_) { return res.end(); }
    let pos = 0, closed = false, reading = false;
    const L = live.get(e.id);
    const buf = Buffer.alloc(1 << 20);
    const done = () => { if (closed) return; closed = true; try { fs.closeSync(fd); } catch (_) {} if (L) { L.ev.off('data', more); L.ev.off('end', more); } clearInterval(iv); try { res.end(); } catch (_) {} };
    const more = () => {
      if (closed || reading) return;
      reading = true;
      (function step () {
        if (closed) return;
        let n = 0; try { n = fs.readSync(fd, buf, 0, buf.length, pos); } catch (_) { return done(); }
        if (n > 0) { pos += n; const okw = res.write(Buffer.from(buf.subarray(0, n))); if (!okw) return res.once('drain', step); return setImmediate(step); }
        reading = false;
        if (!live.has(e.id) || e.status === 'failed' || e.status === 'ready') done();
      })();
    };
    const iv = setInterval(more, 1000);
    if (L) { L.ev.on('data', more); L.ev.on('end', more); }
    res.on('close', done);
    more();
  }
  function pipeFile (file, res) { const r = fs.createReadStream(file); r.pipe(res); r.on('error', () => res.end()); }
  function serveFile (file, mime, req, res) {
    let size; try { size = fs.statSync(file).size; } catch (_) { res.writeHead(404); return res.end(); }
    const h = { 'Content-Type': mime, 'Accept-Ranges': 'bytes' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : size - Number(m[2]), end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (!m[1]) { start = Math.max(0, start); end = size - 1; }
      if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
      res.writeHead(206, Object.assign(h, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size, 'Content-Length': end - start + 1 }));
      if (req.method === 'HEAD') return res.end();
      const r = fs.createReadStream(file, { start, end }); r.pipe(res); r.on('error', () => res.end()); return;
    }
    res.writeHead(200, Object.assign(h, { 'Content-Length': size }));
    if (req.method === 'HEAD') return res.end();
    pipeFile(file, res);
  }

  /* ---------- housekeeping ---------- */
  function limits () { const v = Object.assign({ convertCacheGB: 50, convertKeepDays: 14 }, d.readConfig().videoLinks || {}); return { bytes: Math.max(1, Number(v.convertCacheGB) || 50) * 1073741824, keepMs: Math.max(1, Number(v.convertKeepDays) || 14) * 86400000 }; }
  function remove (id) {
    const e = idx[id]; if (!e) return false;
    const L = live.get(id);
    if (L) { e.status = 'cancelled'; try { L.ff && L.ff.kill('SIGKILL'); } catch (_) {} L.ev.emit('end'); live.delete(id); }
    const qi = queue.indexOf(id); if (qi >= 0) queue.splice(qi, 1);
    for (const f of [fileOf(e), partOf(e), fileOf(e) + '.tmp']) { try { fs.rmSync(f, { force: true }); } catch (_) {} }
    delete idx[id]; save(true); pump();
    return true;
  }
  function trim () {
    const L = limits(), now = Date.now();
    for (const e of Object.values(idx)) {
      if (ACTIVE.includes(e.status)) continue;
      if (e.status !== 'ready' || now - (e.lastUsed || e.created) > L.keepMs) remove(e.id);
    }
    const ready = Object.values(idx).filter(e => e.status === 'ready').sort((a, b) => (a.lastUsed || 0) - (b.lastUsed || 0));
    let total = ready.reduce((n, e) => n + (e.bytes || 0), 0);
    for (const e of ready) { if (total <= L.bytes) break; if (now - (e.lastUsed || 0) < 3600000) continue; total -= e.bytes || 0; remove(e.id); }
  }
  setInterval(trim, 3600000).unref();
  setTimeout(trim, 60000).unref();

  function statusOf (e) {
    if (!e) return null;
    const out = { id: e.id, rel: e.rel, settings: e.set, label: describe(e.set), status: e.status, progress: e.status === 'ready' ? 1 : e.progress || 0, bytes: e.bytes || 0, error: e.error || '', created: e.created, lastUsed: e.lastUsed, readyAt: e.readyAt || 0, copyVideo: !!e.copyVideo, hdr: !!e.hdr };
    if (e.status === 'converting' && e.progress > 0.02 && e.startedAt) out.eta = Math.round((Date.now() - e.startedAt) * (1 - e.progress) / e.progress / 1000);
    if (e.status === 'queued') out.position = queue.indexOf(e.id) + 1;
    return out;
  }
  async function find (rel, s) { const stamp = await sourceStamp(rel); if (stamp === null) return null; return idx[idFor(rel, s, stamp)] || null; }
  function list () { return Object.values(idx).filter(e => e.status !== 'gone').sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0)).map(statusOf); }
  function totals () { const L = limits(); const r = Object.values(idx).filter(e => e.status === 'ready'); return { bytes: r.reduce((n, e) => n + (e.bytes || 0), 0), files: r.length, limitBytes: L.bytes, keepDays: Math.round(L.keepMs / 86400000), converting: running(), queued: queue.length }; }

  return { FORMATS, options, normalize, sign, parse, describe, ensure, serve, find, statusOf, list, totals, remove, trim, formatOk, outName };
}

module.exports = { createLinkConvert, FORMATS };
