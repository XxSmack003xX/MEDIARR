'use strict';
/*
 * Converted direct links (v2.23): a movie or TV link can be shared as MP4 (H.264, H.265 or AV1),
 * WebM (VP9) or MKV (H.264, every audio and subtitle track), with a resolution, quality and audio setting.
 *
 * Since v2.39 a link can also carry an audio track and subtitles: as a track the viewer can switch on, or
 * drawn onto the picture. "mkv-copy" keeps the original video and sound as they are and only changes which
 * tracks are inside.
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
const { LANGS } = require('./player-extras');

/* id → what it makes. `enc` must all be in ffmpeg for the format to be offered. */
const FORMATS = {
  'mp4-h264': { label: 'MP4 · H.264', hint: 'Plays everywhere: browsers, phones, TVs, every player', ext: 'mp4', mime: 'video/mp4', v: 'h264', a: 'aac', enc: ['libx264', 'aac'] },
  'mp4-hevc': { label: 'MP4 · H.265 (HEVC)', hint: 'About half the size of H.264. Apple devices, newer TVs, VLC, Infuse', ext: 'mp4', mime: 'video/mp4', v: 'hevc', a: 'aac', enc: ['libx265', 'aac'] },
  'mp4-av1': { label: 'MP4 · AV1', hint: 'Smallest files. Newer browsers, phones and TVs', ext: 'mp4', mime: 'video/mp4', v: 'av1', a: 'aac', enc: ['libsvtav1', 'aac'] },
  'webm-vp9': { label: 'WebM · VP9', hint: 'Open format for browsers (Chrome, Firefox, Edge) and Android', ext: 'webm', mime: 'video/webm', v: 'vp9', a: 'opus', enc: ['libvpx-vp9', 'libopus'] },
  'mkv-h264': { label: 'MKV · H.264, all tracks', hint: 'Keeps every audio language and subtitle. VLC, Kodi, Infuse, Plex', ext: 'mkv', mime: 'video/x-matroska', v: 'h264', a: 'aac', enc: ['libx264', 'aac'], allTracks: true }
};
/* The original file with other tracks: nothing is re-encoded. Offered through the track choices, not as a format. */
const COPY = 'mkv-copy';
FORMATS[COPY] = { label: 'Original quality · MKV', hint: 'Made into an MKV with the tracks you chose. Picture and sound stay exactly as they are. VLC, Kodi, Infuse, Plex', ext: 'mkv', mime: 'video/x-matroska', v: 'copy', a: 'copy', enc: [], allTracks: true, copy: true };
const RES = { src: 0, '2160': 2160, '1440': 1440, '1080': 1080, '720': 720, '480': 480 };
const QUALITY = { h: 'High', b: 'Balanced', s: 'Small file' };
const AUDIO = { st: 'Stereo', sur: 'Keep surround (up to 5.1)' };
const CRF = { h264: { h: 19, b: 23, s: 28 }, hevc: { h: 21, b: 25, s: 30 }, av1: { h: 26, b: 32, s: 40 }, vp9: { h: 28, b: 34, s: 40 } };
const DEFAULT = { f: 'mp4-h264', r: '1080', q: 'b', a: 'st' };
/*
 * t, the audio track:  d = the usual one (every track in an MKV) · i1-fre = the 2nd audio track, French · lfre = French, wherever it is
 * s, the subtitles:    d = the usual (none; every one in an MKV) · n = none ·
 *                      s… = as a track, b… = drawn onto the picture, followed by i0-eng, leng, or x<id> (a file next to the video or added in MEDIARR)
 */
const T_RE = /^(?:d|i\d{1,3}(?:-[a-z]{2,3})?|l[a-z]{2,3})$/;
const S_RE = /^(?:d|n|[sb](?:i\d{1,3}(?:-[a-z]{2,3})?|l[a-z]{2,3}|x[a-f0-9]{10}))$/;
const SUB_COPY = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle'];   // what an MKV can hold as it is
const SUB_TEXT = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'eia_608', 'subviewer', 'subviewer1', 'microdvd', 'sami', 'realtext', 'stl', 'jacosub', 'mpl2', 'pjs', 'vplayer', 'ttml'];
const SUB_IMAGE = ['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle'];
const CODEC_NAMES = { aac: 'AAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', truehd: 'Dolby TrueHD', dts: 'DTS', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', alac: 'ALAC' };

/* ---------- languages: "en", "eng" and "en-US" are the same one ---------- */
const CANON = (() => { const byName = {}, out = {}; for (const [c, n] of Object.entries(LANGS)) if (c.length === 3 && !byName[n]) byName[n] = c; for (const [c, n] of Object.entries(LANGS)) out[c] = byName[n] || c; return out; })();
function canonLang (c) {
  c = String(c || '').toLowerCase().trim().replace(/_/g, '-');
  if (!c || c === 'und' || c === 'mis' || c === 'zxx' || c === 'unk') return '';
  const base = c.split('-')[0], hit = CANON[c] || CANON[base] || base;
  return /^[a-z]{2,3}$/.test(hit) ? hit : /^[a-z]{2,3}$/.test(CANON[base] || base) ? (CANON[base] || base) : '';
}
const langLabel = c => (c ? LANGS[c] || c.toUpperCase() : '');
const COMMON_LANGS = ['eng', 'spa', 'fre', 'ger', 'ita', 'por', 'pob', 'dut', 'pol', 'rus', 'ukr', 'ara', 'tur', 'hin', 'jpn', 'kor', 'chi'];

/* the audio and subtitle tracks of a file, from ffprobe's streams */
function trackList (streams) {
  const audio = [], subs = [], fonts = [];
  for (const x of streams || []) {
    const tags = x.tags || {}, disp = x.disposition || {}, codec = String(x.codec_name || '').toLowerCase();
    const lang = canonLang(tags.language || tags.LANGUAGE), title = String(tags.title || tags.TITLE || '').trim().slice(0, 80);
    if (x.codec_type === 'audio') audio.push({ i: audio.length, index: x.index, codec, profile: x.profile || '', channels: Number(x.channels) || 0, lang, title, isDefault: !!disp.default, comment: !!disp.comment || /comment(ary)?|audio descri|descriptive/i.test(title) });
    else if (x.codec_type === 'subtitle') subs.push({ i: subs.length, index: x.index, codec, lang, title, isDefault: !!disp.default, forced: !!disp.forced || /\bforced\b/i.test(title), sdh: !!disp.hearing_impaired || /\b(sdh|cc|hearing)\b/i.test(title), comment: !!disp.comment || /commentary/i.test(title), kind: SUB_IMAGE.includes(codec) ? 'image' : SUB_TEXT.includes(codec) ? 'text' : 'other' });
    else if (x.codec_type === 'attachment' && (tags.mimetype || tags.MIMETYPE) && (tags.filename || tags.FILENAME) && (/font|truetype|opentype|sfnt/i.test(tags.mimetype || tags.MIMETYPE) || /\.(ttf|otf|ttc)$/i.test(tags.filename || tags.FILENAME))) fonts.push({ index: x.index });
  }
  return { audio, subs, fonts };
}
const chanLabel = n => (n >= 8 ? '7.1' : n === 7 ? '6.1' : n === 6 ? '5.1' : n === 2 ? 'stereo' : n === 1 ? 'mono' : n ? n + ' channels' : '');
function audioLabel (t) {
  const codec = CODEC_NAMES[t.codec] || t.codec.toUpperCase();
  const name = langLabel(t.lang) || 'Track ' + (t.i + 1);
  return [name, chanLabel(t.channels), codec, t.title && t.title.toLowerCase() !== name.toLowerCase() ? t.title : ''].filter(Boolean).join(' · ');
}
function subLabel (t) {
  const name = langLabel(t.lang) || 'Track ' + (t.i + 1), low = t.title.toLowerCase();
  return [name, t.forced && !/forced/.test(low) ? 'forced' : '', t.sdh && !/\b(sdh|cc|hearing)\b/.test(low) ? 'SDH' : '', low && low !== name.toLowerCase() ? t.title : '', t.kind === 'image' ? 'picture subtitles' : ''].filter(Boolean).join(' · ');
}
const extId = id => crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 10);
const defaultAudio = auds => auds.find(x => x.isDefault) || auds[0] || null;
/* the best track in a language: not a commentary, the file's default first, then the most channels */
const bestAudio = (auds, lang) => auds.filter(x => x.lang === lang).sort((a, b) => (a.comment - b.comment) || (b.isDefault - a.isDefault) || (b.channels - a.channels) || (a.i - b.i))[0] || null;
/* full subtitles before forced ones, text before pictures */
const bestSub = (subs, lang) => subs.filter(x => x.lang === lang && x.kind !== 'other').sort((a, b) => (a.comment - b.comment) || (a.forced - b.forced) || ((a.kind === 'image') - (b.kind === 'image')) || (a.sdh - b.sdh) || (b.isDefault - a.isDefault) || (a.i - b.i))[0] || null;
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
  const CAN_BURN_TEXT = FILTERS.has('subtitles');
  const formatOk = id => !!FORMATS[id] && !!d.ffmpeg() && FORMATS[id].enc.every(e => ENCODERS.has(e));
  const MAX_JOBS = Math.max(1, Number(process.env.MEDIARR_CONVERT_JOBS) || 1);

  /* ---------- settings in the link ---------- */
  function normalize (o) {
    o = o || {};
    const f = FORMATS[o.f] ? o.f : DEFAULT.f, F = FORMATS[f];
    const s = { f, r: RES[o.r] != null ? String(o.r) : DEFAULT.r, q: QUALITY[o.q] ? o.q : DEFAULT.q, a: AUDIO[o.a] ? o.a : DEFAULT.a };
    let t = T_RE.test(String(o.t || '')) ? String(o.t) : 'd', u = S_RE.test(String(o.s || '')) ? String(o.s) : 'd';
    if (!F.allTracks && u === 'n') u = 'd';   // none is already the default there
    if (F.copy) { s.r = 'src'; s.q = 'h'; s.a = 'sur'; if (u[0] === 'b') u = 's' + u.slice(1); }   // nothing is re-encoded
    if (t !== 'd' || u !== 'd') { s.t = t; s.s = u; }   // left out by default, so earlier links and their copies stay the same
    return s;
  }
  const codeOf = s => [s.f, s.r, s.q, s.a].concat(s.t || s.s ? [s.t || 'd', s.s || 'd'] : []).join('.');
  const sigOf = (keyId, code) => crypto.createHmac('sha256', SECRET).update(keyId + '|' + code).digest('hex').slice(0, 16);
  function sign (keyId, settings) { const c = codeOf(normalize(settings)); return c + '.' + sigOf(keyId, c); }
  function parse (keyId, c) {
    const m = String(c || '').match(/^([a-z0-9-]+)\.(src|\d{3,4})\.([hbs])\.(st|sur)(?:\.([a-z0-9-]{1,12})\.([a-z0-9-]{1,14}))?\.([a-f0-9]{16})$/);
    if (!m) return null;
    const code = m.slice(1, 5).concat(m[5] ? [m[5], m[6]] : []).join('.');
    const want = sigOf(keyId, code);
    if (!crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[7]))) return null;
    if (!FORMATS[m[1]] || RES[m[2]] == null) return null;
    const s = { f: m[1], r: m[2], q: m[3], a: m[4] };
    if (m[5]) { if (!T_RE.test(m[5]) || !S_RE.test(m[6])) return null; s.t = m[5]; s.s = m[6]; }
    return s;
  }
  // "i1-fre" → { i: 1, lang: 'fre' } · "lfre" → { lang: 'fre' } · "x12ab…" → { ext: '12ab…' }
  function sel (v) {
    let m;
    if ((m = /^i(\d+)(?:-([a-z]+))?$/.exec(v))) return { i: Number(m[1]), lang: m[2] || '' };
    if ((m = /^l([a-z]+)$/.exec(v))) return { lang: m[1] };
    if ((m = /^x([a-f0-9]+)$/.exec(v))) return { ext: m[1] };
    return null;
  }
  function describe (s) {
    const F = FORMATS[s.f], out = [F.label];
    if (!F.copy) out.push(s.r === 'src' ? 'original size' : s.r + 'p', QUALITY[s.q].toLowerCase(), s.a === 'st' ? 'stereo' : 'surround');
    const t = sel(s.t || 'd'), u = sel((s.s || 'd').slice(1));
    if (t) out.push(t.lang ? langLabel(t.lang) + ' audio' : 'audio track ' + (t.i + 1));
    if (s.s === 'n') out.push('no subtitles');
    else if (u) out.push((u.ext ? 'subtitles from a file' : u.lang ? langLabel(u.lang) + ' subtitles' : 'subtitle track ' + (u.i + 1)) + (s.s[0] === 'b' ? ' (always on)' : ''));
    return out.join(' · ');
  }
  function options () {
    return {
      formats: Object.entries(FORMATS).filter(([id, f]) => !f.copy && formatOk(id)).map(([id, f]) => ({ id, label: f.label, hint: f.hint, ext: f.ext, allTracks: !!f.allTracks })),
      copy: formatOk(COPY) ? { id: COPY, label: FORMATS[COPY].label, hint: FORMATS[COPY].hint, ext: 'mkv', allTracks: true } : null, burnText: CAN_BURN_TEXT,
      res: Object.keys(RES).sort((a, b) => (a === 'src' ? -1 : b === 'src' ? 1 : RES[b] - RES[a])).map(id => ({ id, label: id === 'src' ? 'Same as the original' : id + 'p' + (id === '2160' ? ' (4K)' : '') })),
      quality: Object.entries(QUALITY).map(([id, label]) => ({ id, label })),
      audio: Object.entries(AUDIO).map(([id, label]) => ({ id, label })),
      default: DEFAULT, ffmpeg: !!d.ffmpeg(), hdrToSdr: CAN_TONEMAP
    };
  }

  /* ---------- what a file has to choose from ---------- */
  const extOf = async rel => ((d.extSubs && await d.extSubs(rel)) || []).map(x => Object.assign({ x: extId(x.id), lang: canonLang(x.lang) }, { id: x.id, label: x.label, detail: x.detail || '', source: x.source || '', forced: /forced/i.test(x.label || '') }));
  async function tracksFor (rel) {
    const input = d.mediaInput(rel); if (!input) return null;
    const [j, ext] = await Promise.all([d.probeJson(input), extOf(rel).catch(() => [])]);
    const T = trackList(j && j.streams), def = defaultAudio(T.audio);
    const tok = t => 'i' + t.i + (t.lang ? '-' + t.lang : '');
    return {
      read: !!(j && Array.isArray(j.streams) && j.streams.length),
      audio: T.audio.map(t => ({ id: tok(t), lang: t.lang, label: audioLabel(t), isDefault: t === def })),
      subs: T.subs.filter(t => t.kind !== 'other').map(t => ({ id: tok(t), lang: t.lang, label: subLabel(t), kind: t.kind, forced: t.forced }))
        .concat(ext.map(x => ({ id: 'x' + x.x, lang: x.lang, label: x.label, kind: 'text', forced: x.forced, file: x.source === 'file', added: x.source !== 'file', detail: x.detail })))
    };
  }
  /* a season or show: the languages in a few of its episodes (track numbers differ from file to file) */
  async function languagesFor (rels) {
    const n = rels.length, pick = [...new Set(n ? [0, Math.floor((n - 1) / 2), n - 1] : [])].map(i => rels[i]);
    const all = (await Promise.all(pick.map(r => tracksFor(r).catch(() => null)))).filter(Boolean);
    const uniq = k => [...new Set(all.flatMap(x => x[k].map(t => t.lang)).filter(Boolean))].map(l => ({ id: 'l' + l, lang: l, label: langLabel(l), image: k === 'subs' && all.every(x => x.subs.filter(t => t.lang === l).every(t => t.kind === 'image')) })).sort((a, b) => a.label.localeCompare(b.label));
    const audio = uniq('audio'), subs = uniq('subs');
    const more = have => COMMON_LANGS.filter(l => !have.some(h => h.lang === l)).map(l => ({ id: 'l' + l, lang: l, label: langLabel(l) })).sort((a, b) => a.label.localeCompare(b.label));
    return { read: true, checked: all.length, videos: n, audio, subs, moreAudio: more(audio), moreSubs: more(subs) };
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
  try { for (const n of fs.readdirSync(DIR)) if (n.startsWith('work-')) fs.rmSync(path.join(DIR, n), { recursive: true, force: true }); } catch (_) {}
  const live = new Map();   // id → { ev: EventEmitter, ff, written }
  const queue = [];

  async function sourceStamp (rel) {
    if (!d.isLocalSource()) return '';
    try { const s = await fs.promises.stat(d.localTarget(rel)); return s.size + ':' + Math.round(s.mtimeMs); } catch (_) { return null; }
  }
  // subtitles picked by language can come from a file next to the video: when one is added, make a new copy
  async function stampFor (rel, s) {
    const stamp = await sourceStamp(rel);
    if (stamp === null || !/^[sb][lx]/.test(s.s || '')) return stamp;
    let sig = ''; try { sig = (await extOf(rel)).map(x => x.x).sort().join(','); } catch (_) {}
    return stamp + '|' + sig;
  }
  const idFor = (rel, s, stamp) => crypto.createHash('sha1').update(rel + '\0' + codeOf(s) + '\0' + (stamp || '')).digest('hex').slice(0, 24);

  /** the conversion of `rel` with settings `s`: starts it if needed. */
  async function ensure (rel, s, why) {
    const stamp = await stampFor(rel, s);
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
    e.status = 'failed'; e.error = String(msg || 'Conversion failed').replace(/https?:\/\/[^\s'"]+/g, 'the video').slice(0, 300); e.failedAt = Date.now();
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
  function plan (info, s, ext) {
    const F = FORMATS[s.f], streams = (info && info.streams) || [];
    const vs = streams.find(x => x.codec_type === 'video' && !(x.disposition && x.disposition.attached_pic));
    const T = trackList(streams), notes = [];
    // the audio: the track asked for, else that language, else what it would have been anyway
    const want = sel(s.t || 'd');
    let audio = null;
    if (want) {
      const at = want.i != null ? T.audio[want.i] : null;
      audio = at && (at.lang === want.lang || !want.lang) ? at : want.lang ? bestAudio(T.audio, want.lang) : null;
      if (!audio && T.audio.length) notes.push('This video has no ' + (want.lang ? langLabel(want.lang) + ' audio' : 'audio track ' + (want.i + 1)) + ', so its usual audio is used.');
    }
    const chosenAudio = !!audio;
    const auds = audio ? [audio] : F.allTracks ? T.audio : [defaultAudio(T.audio)].filter(Boolean);
    // the subtitles
    const sw = sel((s.s || 'd').slice(1));
    let sub = null, subExt = null, burn = false;
    if (sw) {
      ext = ext || [];
      if (sw.ext) subExt = ext.find(x => x.x === sw.ext) || null;
      else {
        const at = sw.i != null ? T.subs[sw.i] : null;
        sub = at && at.kind !== 'other' && (at.lang === sw.lang || !sw.lang) ? at : sw.lang ? bestSub(T.subs, sw.lang) : null;
        const file = sw.lang ? ext.filter(x => x.lang === sw.lang).sort((a, b) => a.forced - b.forced)[0] : null;
        // a full text file beats forced-only or picture subtitles
        if (file && !(at && sub === at) && (!sub || (!file.forced && (sub.forced || sub.kind === 'image')))) { sub = null; subExt = file; }
      }
      if (!sub && !subExt) notes.push(sw.ext ? 'The subtitle file isn’t there any more, so there are no subtitles.' : 'This video has no ' + (sw.lang ? langLabel(sw.lang) + ' subtitles' : 'subtitle track ' + (sw.i + 1)) + '.');
      else {
        const image = !!sub && sub.kind === 'image';
        burn = !F.copy && !!vs && (s.s[0] === 'b' || (image && F.ext !== 'mkv'));   // only an MKV can carry picture subtitles as a track
        if (burn && !image && !CAN_BURN_TEXT) burn = false;
        if (burn && s.s[0] !== 'b') notes.push('These subtitles are pictures, which only an MKV can carry as a track, so they’re always on.');
        if (image && !burn && F.ext !== 'mkv') { sub = null; }
      }
    }
    const softSubs = sub || subExt ? (burn || !sub ? [] : [sub]) : F.allTracks && (s.s || 'd') === 'd' ? T.subs.filter(t => t.kind !== 'other') : [];
    const hdr = !!(vs && /smpte2084|arib-std-b67/.test(vs.color_transfer || ''));
    const tenBit = !!(vs && /10|12/.test(vs.pix_fmt || ''));
    const h = vs ? Number(vs.height) || 0 : 0;
    const target = RES[s.r] || 0;
    const scale = target && h > target;
    const dur = Number((info && info.format && info.format.duration) || (vs && vs.duration) || 0);
    const vcodec = vs ? String(vs.codec_name || '') : '';
    const w = vs ? Number(vs.width) || 0 : 0;
    const copyVideo = F.copy ? !!vs : !!vs && !burn && vcodec === F.v && !scale && s.q !== 's' && !hdr && !(F.v === 'h264' && tenBit) && !(F.ext === 'mp4' && F.v === 'hevc' && tenBit);
    return { vs, auds, chosenAudio, sub, subExt, burn, softSubs, fonts: T.fonts, notes, hdr, w, h, scale, target, dur, copyVideo, vcodec };
  }
  // work: { cwd, sub, fonts } when a subtitle was written to a file first
  function args (input, s, P, speed, work) {
    const F = FORMATS[s.f];
    const a = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:3'];
    if (F.copy) a.push('-fflags', '+genpts');
    a.push('-i', input);
    const softFile = !!P.subExt && !P.burn, burnImage = P.burn && !!P.sub && P.sub.kind === 'image';
    if (softFile) a.push('-i', work.sub);
    const vf = [];
    if (!P.copyVideo) {
      if (P.hdr && CAN_TONEMAP) vf.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
      if (P.scale) vf.push('scale=-2:' + P.target + ':flags=lanczos');
      if (P.burn && !burnImage) vf.push('subtitles=f=' + work.sub + (work.fonts ? ':fontsdir=fonts' : ''));   // plain names inside the work folder: nothing to escape
    }
    if (burnImage) {
      // picture subtitles are drawn on their own canvas (often the full 16:9 disc frame): fit it inside the picture, at the bottom
      const H = P.scale ? P.target : P.h, W = P.scale ? Math.max(2, Math.round(P.w * P.target / P.h / 2) * 2) : P.w;
      a.push('-filter_complex', '[0:' + P.vs.index + ']' + (vf.length ? vf.join(',') : 'null') + '[pic];[0:' + P.sub.index + ']scale=w=' + W + ':h=' + H + ':force_original_aspect_ratio=decrease[txt];[pic][txt]overlay=x=(W-w)/2:y=H-h:eof_action=pass,format=yuv420p[out]', '-map', '[out]');
    } else a.push('-map', '0:V:0?');
    if (P.auds.length) for (const t of P.auds) a.push('-map', '0:' + t.index); else a.push('-map', '0:a:0?');
    if (softFile) a.push('-map', '1:0');
    for (const t of P.softSubs) a.push('-map', '0:' + t.index);
    const keepFonts = F.ext === 'mkv' && P.softSubs.some(t => /^(ass|ssa)$/.test(t.codec)) ? P.fonts : [];
    for (const t of keepFonts) a.push('-map', '0:' + t.index);
    if (P.copyVideo) { a.push('-c:v', 'copy'); if (F.v === 'hevc' && F.ext === 'mp4') a.push('-tag:v', 'hvc1'); }
    else {
      if (!burnImage) { vf.push('format=yuv420p'); a.push('-vf', vf.join(',')); }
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
    if (F.copy) a.push('-c:a', 'copy');
    else (P.auds.length ? P.auds : [{ channels: 2 }]).forEach((t, i) => {
      const ac = Number(t.channels) || 2;
      const ch = s.a === 'st' ? Math.min(2, ac) : Math.min(6, ac);
      const sel = ':a:' + i;
      if (t.codec === F.a && ac <= ch) { a.push('-c' + sel, 'copy'); return; }
      if (F.a === 'opus') { a.push('-c' + sel, 'libopus', '-b' + sel, ch > 2 ? '256k' : ch === 1 ? '64k' : '128k', '-ac' + sel, String(ch)); if (ch > 2) a.push('-mapping_family' + sel, '1'); }
      else a.push('-c' + sel, 'aac', '-b' + sel, ch > 2 ? '384k' : ch === 1 ? '96k' : '192k', '-ac' + sel, String(ch));
    });
    if (P.chosenAudio) a.push('-disposition:a:0', 'default');
    // subtitles as tracks: an MKV takes most as they are; MP4 and WebM have their own text format
    const subs = softFile ? [{ codec: work.codec, file: true }] : P.softSubs;
    subs.forEach((t, i) => a.push('-c:s:' + i, F.ext === 'mp4' ? 'mov_text' : F.ext === 'webm' ? 'webvtt' : t.file ? (t.codec === 'ass' ? 'ass' : 'srt') : SUB_COPY.includes(t.codec) ? 'copy' : 'srt'));
    if (softFile && P.subExt.lang) a.push('-metadata:s:s:0', 'language=' + P.subExt.lang);
    if (softFile || P.sub && !P.burn) a.push('-disposition:s:0', 'default');   // chosen on purpose: players show it without asking
    if (keepFonts.length) a.push('-c:t', 'copy');
    a.push('-max_muxing_queue_size', '4096');
    // written to a pipe, so every container comes out streamable while it's being made
    if (F.ext === 'mp4') a.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4');
    else a.push('-f', F.ext === 'webm' ? 'webm' : 'matroska');
    a.push('pipe:1');
    return a;
  }
  /* a text subtitle as a file ffmpeg can draw or add: one next to the video, or a track taken out of it */
  function ffrun (list, cwd, L) {
    return new Promise(resolve => {
      let p, err = ''; try { p = spawn(d.ffmpeg(), ['-hide_banner', '-nostdin', '-loglevel', 'error'].concat(list), { cwd, stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { return resolve({ code: -1, err: e.message }); }
      L.ff = p;
      p.stderr.on('data', c => { err = (err + c).slice(-2000); });
      p.on('error', e => resolve({ code: -1, err: e.message })); p.on('close', code => resolve({ code, err }));
    });
  }
  async function subtitleFile (e, P, input, L) {
    const cwd = path.join(DIR, 'work-' + e.id);
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.mkdirSync(path.join(cwd, 'fonts'), { recursive: true });
    if (P.subExt) {
      const f = await d.extSubFile(e.rel, P.subExt.id);
      if (!f || !f.text.trim()) throw new Error('Couldn’t read the subtitle file');
      const ass = f.ext === 'ass' || f.ext === 'ssa', name = 'sub.' + (ass ? 'ass' : f.ext === 'vtt' ? 'vtt' : 'srt');
      fs.writeFileSync(path.join(cwd, name), f.text);
      return { cwd, sub: name, codec: ass ? 'ass' : 'srt', fonts: false };
    }
    // the whole file has to be read once to find every line of a track inside it
    e.phase = 'subtitles';
    const a = [];
    const fonts = /^(ass|ssa)$/.test(P.sub.codec) ? P.fonts.slice(0, 60) : [];
    for (const t of fonts) a.push('-dump_attachment:' + t.index, path.join('fonts', 'f' + t.index + '.ttf'));   // our own names, not the ones in the file
    const r = await ffrun(a.concat('-i', input, '-map', '0:' + P.sub.index, '-c:s', 'ass', '-y', 'sub.ass'), cwd, L);
    e.phase = '';
    if (e.status !== 'converting') return null;
    if (r.code !== 0 || !fs.existsSync(path.join(cwd, 'sub.ass'))) throw new Error('Couldn’t read that subtitle track' + (r.err ? ' (' + r.err.trim().split('\n').pop().slice(0, 160) + ')' : ''));
    return { cwd, sub: 'sub.ass', codec: 'ass', fonts: fonts.length > 0 };
  }
  async function run (e) {
    try { await convert(e); } finally { fs.rm(path.join(DIR, 'work-' + e.id), { recursive: true, force: true }, () => {}); }
  }
  async function convert (e) {
    let input = d.mediaInput(e.rel);
    if (!input) throw new Error('Can’t open that file');
    if (!/^https?:/i.test(input)) input = path.resolve(input);   // ffmpeg may run in its work folder
    e.status = 'converting'; e.startedAt = Date.now(); e.progress = 0; e.bytes = 0; e.error = '';
    const L = { ev: new EventEmitter(), ff: null, written: 0 };
    L.ev.setMaxListeners(100);
    live.set(e.id, L);
    save(true);
    const info = await probe(input);
    if (e.status !== 'converting') return;   // removed meanwhile
    const P = plan(info, e.set, /^[sb][ilx]/.test(e.set.s || '') ? await extOf(e.rel).catch(() => []) : []);
    if (FORMATS[e.set.f].copy) {
      const size = Number(info && info.format && info.format.size) || 0;
      let free = Infinity; try { const st = await fs.promises.statfs(DIR); free = st.bavail * st.bsize; } catch (_) {}
      if (size && size * 2 > free) throw new Error('Not enough free space on the server for a copy of this video (' + Math.ceil(size * 2 / 1073741824) + ' GB needed while it’s made)');
    }
    e.note = P.notes.join(' '); e.burn = P.burn;
    const work = P.subExt || (P.burn && P.sub.kind === 'text') ? await subtitleFile(e, P, input, L) : null;
    if (e.status !== 'converting') return;
    e.duration = P.dur || 0; e.copyVideo = P.copyVideo; e.hdr = P.hdr;
    const ff = spawn(d.ffmpeg(), args(input, e.set, P, d.encSpeed(), work), { cwd: work ? work.cwd : undefined, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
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
    await waitFor(e, () => fs.existsSync(partOf(e)) || !ACTIVE.includes(e.status) || res.destroyed, 1800000);
    if (res.destroyed) return;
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
    const out = { id: e.id, rel: e.rel, settings: e.set, label: describe(e.set), status: e.status, progress: e.status === 'ready' ? 1 : e.progress || 0, bytes: e.bytes || 0, error: e.error || '', created: e.created, lastUsed: e.lastUsed, readyAt: e.readyAt || 0, copyVideo: !!e.copyVideo, hdr: !!e.hdr, note: e.note || '', phase: e.phase || '' };
    if (e.status === 'converting' && e.progress > 0.02 && e.startedAt) out.eta = Math.round((Date.now() - e.startedAt) * (1 - e.progress) / e.progress / 1000);
    if (e.status === 'queued') out.position = queue.indexOf(e.id) + 1;
    return out;
  }
  async function find (rel, s) { const stamp = await stampFor(rel, s); if (stamp === null) return null; return idx[idFor(rel, s, stamp)] || null; }
  function list () { return Object.values(idx).filter(e => e.status !== 'gone').sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0)).map(statusOf); }
  function totals () { const L = limits(); const r = Object.values(idx).filter(e => e.status === 'ready'); return { bytes: r.reduce((n, e) => n + (e.bytes || 0), 0), files: r.length, limitBytes: L.bytes, keepDays: Math.round(L.keepMs / 86400000), converting: running(), queued: queue.length }; }

  const isCopy = s => !!(s && FORMATS[s.f] && FORMATS[s.f].copy);
  return { FORMATS, isCopy, tracksFor, languagesFor, options, normalize, sign, parse, describe, ensure, serve, find, statusOf, list, totals, remove, trim, formatOk, outName };
}

module.exports = { createLinkConvert, FORMATS };
