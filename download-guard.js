'use strict';
/*
 * Download guard (v2.27): checks what Radarr and Sonarr download through SABnzbd, and removes downloads that
 * can't be imported, so the app grabs a different release instead of getting stuck.
 *
 * Only downloads Radarr or Sonarr sent to SABnzbd are looked at (SABnzbd's job id = the app's download id);
 * everything else in SABnzbd is left alone. Checks:
 *   dangerous   the download contains programs or scripts (.exe, .scr, .lnk, .bat…): a fake release
 *   encrypted   SABnzbd found a password-protected archive
 *   noVideo     nothing in it can be a video (no video files, no archives), or only a sample
 *   wrongName   the release name isn't the movie or episode it was grabbed for (asked of Radarr/Sonarr's own parser)
 *   notUpgrade  Radarr/Sonarr won't import it because it isn't an upgrade of the file it has
 *   importBlocked  Radarr/Sonarr can't import it for another reason
 * Fix import (on by default): when a finished download is blocked only over its name ("matched by ID", "unable to
 * parse"…), Radarr/Sonarr's manual import is asked what the files are; if they're the movie or episodes that were
 * grabbed, they're imported (ManualImport command) instead of removed. Another movie/episode, a sample, not an
 * upgrade and other real objections aren't overridden.
 * Name and import problems must last a grace period first. Removing goes through Radarr/Sonarr: they delete it
 * from SABnzbd, blocklist that release and search for another. (Or, if chosen, it's only deleted from SABnzbd.)
 * API: /api/admin/guard (admins).
 */
const fs = require('fs');
const path = require('path');

const DANGEROUS = /\.(exe|scr|com|bat|cmd|msi|msp|lnk|pif|vbs|vbe|jse?|wsf|wsh|hta|ps1|psm1|jar|apk|dll|cpl|reg|scf|application|gadget)$/i;
const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|mts|mpg|mpeg|webm|flv|vob|iso|divx|xvid|ogm|rmvb|3gp)$/i;
const ARCHIVE = /\.(rar|r\d{2}|s\d{2}|\d{3}|7z|zip|par2|tar|gz)$|\.part\d+\.rar$/i;
const KNOWN_EXT = /\.[a-z0-9]{2,5}$/i;
const REASONS = {
  dangerous: { label: 'Contains programs or scripts', immediate: true },
  encrypted: { label: 'Password-protected', immediate: true },
  noVideo: { label: 'No video in it', immediate: true },
  wrongName: { label: 'Name doesn’t match', immediate: false },
  notUpgrade: { label: 'Not an upgrade', immediate: false },
  importBlocked: { label: 'Can’t be imported', immediate: false }
};
const DEFAULTS = { mode: 'remove', action: 'blocklist', graceMinutes: 10, fixImports: true, checks: { dangerous: true, encrypted: true, noVideo: true, wrongName: true, notUpgrade: true, importBlocked: true } };
// Manual-import objections that are only about the name, which telling Radarr/Sonarr what the file is fixes…
const NAME_REJECT = /pars|matched (to (series|movie) )?by id|manual import|unknown (series|movie)|(series|movie|episode)s? (was )?not found|not found in|unexpected considering|title mismatch|does ?n[o']t match|invalid (season|episode)|could ?n[o']t (find|identify|match)|no (series|movie|episode)s? (found|selected|matched)|unable to (identify|determine)|choose|select/i;
// …and ones it doesn't, which mean the file really shouldn't be imported
const HARD_REJECT = /upgrade|sample|already|existing|exists|free space|disk|locked|in use|unpack|extract|corrupt|cutoff|not wanted|unmonitored|permission|access|recycl|size|runtime|too short|password|dangerous|executable/i;
const TICK_MS = Number(process.env.MEDIARR_GUARD_TICK_MS) || 60000;
const FIX_POLL_MS = Number(process.env.MEDIARR_GUARD_FIX_POLL_MS) || 1500;
const APPS = { radarr: 'Radarr', sonarr: 'Sonarr' };

function classify (msgs) {
  const t = msgs.join(' \n ');
  if (/dangerous|executable|\.exe\b|potentially (harmful|dangerous)/i.test(t)) return 'dangerous';
  if (/password|encrypted/i.test(t)) return 'encrypted';
  if (/no (video )?files (were )?found (that )?(are )?eligible|no files found are eligible|no video files|sample/i.test(t)) return 'noVideo';
  if (/not an upgrade|not a (quality )?upgrade|existing file.*(better|same)|already (has|have) a file/i.test(t)) return 'notUpgrade';
  if (/unable to (parse|identify)|could ?n[o']t (be )?pars|title mismatch|unexpected considering|matched to (series|movie) by id|manual import required|invalid (season|episode)|not found in (series|movie)|unknown (series|movie)|was not (found|matched)|does not match/i.test(t)) return 'wrongName';
  return t.trim() ? 'importBlocked' : '';
}

function createDownloadGuard (d) {
  const FILE = path.join(d.dataDir, 'download-guard.json');
  let st = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { return {}; } })();
  st.log = Array.isArray(st.log) ? st.log : []; st.acted = st.acted || {}; st.ignored = st.ignored || {}; st.seen = st.seen || {}; st.fixTried = st.fixTried || {};
  const save = () => { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(st)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { d.log('download guard: ' + e.message); } };
  const cfg = () => { const c = Object.assign({}, DEFAULTS, d.readConfig().downloadGuard || {}); c.checks = Object.assign({}, DEFAULTS.checks, c.checks || {}); return c; };
  const arrCfg = svc => { const a = d.readConfig()[svc] || {}; return a.url && a.apiKey ? a : null; };
  const filesCache = new Map(), parseCache = new Map();
  let last = { at: 0, sab: null, arrs: {}, flagged: [], watching: 0, error: '' };
  let running = false;

  async function arr (svc, method, sub, body, timeout) {
    const a = arrCfg(svc);
    // (a DELETE body needs its length set, or Node sends it unframed and Radarr/Sonarr never see it)
    const buf = body ? Buffer.from(JSON.stringify(body)) : null;
    const up = await d.upstream(d.normUrl(a.url) + sub, { method, headers: Object.assign({ 'X-Api-Key': a.apiKey, Accept: 'application/json' }, buf ? { 'Content-Type': 'application/json', 'Content-Length': buf.length } : {}), body: buf, timeout: timeout || 30000 });
    if (up.status >= 400) { const e = new Error(APPS[svc] + ' answered HTTP ' + up.status); e.status = up.status; throw e; }
    const t = up.body ? up.body.toString('utf8') : '';
    return t ? JSON.parse(t) : {};
  }
  async function arrQueue (svc) {
    const inc = svc === 'sonarr' ? '&includeSeries=true&includeEpisode=true&includeUnknownSeriesItems=false' : '&includeMovie=true&includeUnknownMovieItems=false';
    const j = await arr(svc, 'GET', '/api/v3/queue?page=1&pageSize=500' + inc);
    return Array.isArray(j) ? j : (j.records || []);
  }

  /* ---------- checks on what's in SABnzbd ---------- */
  async function filesOf (nzo) {
    if (filesCache.has(nzo)) return filesCache.get(nzo);
    const r = await d.sabCall('get_files', '&value=' + encodeURIComponent(nzo));
    const files = r.ok && r.data && Array.isArray(r.data.files) ? r.data.files.map(f => ({ name: String(f.filename || ''), mb: Number(f.mb) || 0 })) : null;
    if (files && files.length) filesCache.set(nzo, files);
    return files;
  }
  function judgeFiles (files) {
    if (!files || !files.length) return null;
    const names = files.map(f => f.name);
    const bad = names.filter(n => DANGEROUS.test(n));
    if (bad.length) return { reason: 'dangerous', detail: 'It contains ' + bad.slice(0, 3).join(', ') + (bad.length > 3 ? ' and ' + (bad.length - 3) + ' more' : '') + ', not a video. Fake releases do this.' };
    // posts with meaningless file names (no extensions) can't be judged before they're downloaded
    const unnamed = names.filter(n => !KNOWN_EXT.test(n)).length;
    if (unnamed > names.length / 2) return null;
    const vids = files.filter(f => VIDEO.test(f.name)), arch = names.filter(n => ARCHIVE.test(n) && !/\.par2$/i.test(n));
    if (!vids.length && !arch.length) return { reason: 'noVideo', detail: 'Nothing in it can be a video: ' + names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : '') };
    if (vids.length && !arch.length && vids.every(f => /(^|[^a-z])sample([^a-z]|$)/i.test(f.name) || f.mb < 40)) return { reason: 'noVideo', detail: 'Only a sample: ' + vids.map(f => f.name).slice(0, 2).join(', ') };
    return null;
  }
  async function judgeName (svc, name, recs) {
    const key = svc + ':' + name;
    let p = parseCache.get(key);
    if (!p) { p = await arr(svc, 'GET', '/api/v3/parse?title=' + encodeURIComponent(name)); parseCache.set(key, p); if (parseCache.size > 500) parseCache.delete(parseCache.keys().next().value); }
    const r = recs[0];
    if (svc === 'radarr') {
      if (!p.parsedMovieInfo) return null;   // obfuscated names still import: Radarr knows the download by its id
      if (!p.movie) return { reason: 'wrongName', detail: 'Radarr reads “' + name + '” as ' + ((p.parsedMovieInfo.movieTitles || [p.parsedMovieInfo.movieTitle]).filter(Boolean)[0] || 'something else') + ', which isn’t in your library.' };
      if (r.movieId && p.movie.id !== r.movieId) return { reason: 'wrongName', detail: 'The name is for ' + p.movie.title + (p.movie.year ? ' (' + p.movie.year + ')' : '') + ', but it was grabbed for ' + ((r.movie && r.movie.title) || 'another movie') + '.' };
      return null;
    }
    if (!p.parsedEpisodeInfo) return null;
    if (!p.series) return { reason: 'wrongName', detail: 'Sonarr reads “' + name + '” as ' + (p.parsedEpisodeInfo.seriesTitle || 'a show') + ', which isn’t in your library.' };
    if (r.seriesId && p.series.id !== r.seriesId) return { reason: 'wrongName', detail: 'The name is for ' + p.series.title + ', but it was grabbed for ' + ((r.series && r.series.title) || 'another show') + '.' };
    const want = recs.map(x => x.episodeId).filter(Boolean);
    const got = (p.episodes || []).map(e => e.id);
    if (want.length && got.length && !want.some(id => got.includes(id))) {
      const se = e => 'S' + String(e.seasonNumber).padStart(2, '0') + 'E' + String(e.episodeNumber).padStart(2, '0');
      const w = recs.map(x => x.episode).filter(Boolean);
      return { reason: 'wrongName', detail: 'The name is for ' + (p.episodes || []).slice(0, 2).map(se).join(', ') + ', but it was grabbed for ' + (w.length ? w.slice(0, 2).map(se).join(', ') : 'other episodes') + '.' };
    }
    return null;
  }

  /* ---------- fixing an import: tell Radarr/Sonarr which movie/episodes the files are ---------- */
  const plans = new Map();
  async function planFix (svc, recs) {
    const r0 = recs[0];
    const items = await arr(svc, 'GET', '/api/v3/manualimport?downloadId=' + encodeURIComponent(r0.downloadId) + '&filterExistingFiles=true' + (svc === 'sonarr' && r0.seriesId ? '&seriesId=' + r0.seriesId : ''), null, 60000);
    if (!Array.isArray(items)) return null;
    const vids = items.filter(i => VIDEO.test(String(i.path || i.name || '')) && !/(^|[^a-z])sample([^a-z]|$)/i.test(String(i.name || i.relativePath || i.path || '')));
    if (!vids.length) return null;
    const wanted = recs.map(x => x.episodeId).filter(Boolean);
    const files = [], notes = [];
    for (const i of vids) {
      const rej = (i.rejections || []).map(x => String(x.reason || x.message || x || ''));
      if (rej.some(x => HARD_REJECT.test(x) || !NAME_REJECT.test(x))) { notes.push(rej.join('; ')); continue; }
      const f = { path: i.path, quality: i.quality, languages: i.languages || [], releaseGroup: i.releaseGroup || '', downloadId: r0.downloadId };
      if (i.indexerFlags != null) f.indexerFlags = i.indexerFlags;
      if (i.releaseType != null) f.releaseType = i.releaseType;
      if (svc === 'radarr') {
        if (i.movie && i.movie.id && i.movie.id !== r0.movieId) return null;   // it's another movie: let it be removed
        if (!(i.movie && i.movie.id) && vids.length > 1) continue;            // several unknown videos: can't tell which is the movie
        f.movieId = r0.movieId;
      } else {
        if (i.series && i.series.id && i.series.id !== r0.seriesId) return null;   // another show
        let eps = (i.episodes || []).map(e => e.id).filter(Boolean);
        if (eps.length && wanted.length && !eps.every(id => wanted.includes(id))) return null;   // other episodes than were grabbed
        if (!eps.length) { if (vids.length === 1 && wanted.length) eps = wanted; else continue; }
        f.seriesId = r0.seriesId; f.episodeIds = eps;
        if (i.seasonNumber != null) f.seasonNumber = i.seasonNumber;
      }
      files.push(f);
    }
    if (!files.length) return null;
    const what = svc === 'sonarr' ? whatSonarr(recs) : whatRadarr(recs);
    return { files, summary: APPS[svc] + ' can import ' + (files.length === 1 ? 'the file' : files.length + ' files') + ' as ' + what + (notes.length ? ' (' + notes.length + ' other file' + (notes.length > 1 ? 's' : '') + ' skipped)' : '') + '.' };
  }
  async function fix (item, plan, how) {
    st.fixTried[item.downloadId] = Date.now();
    let ok = false, note = '';
    try {
      const cmd = await arr(item.svc, 'POST', '/api/v3/command', { name: 'ManualImport', importMode: 'auto', files: plan.files });
      let status = String(cmd.status || 'queued'), msg = '';
      for (let i = 0; i < 20 && cmd.id && !/completed|failed|aborted|cancelled/i.test(status); i++) {
        await new Promise(r => setTimeout(r, FIX_POLL_MS));
        try { const c2 = await arr(item.svc, 'GET', '/api/v3/command/' + cmd.id); status = String(c2.status || status); msg = c2.message || c2.exception || ''; } catch (_) {}
      }
      if (/failed|aborted|cancelled/i.test(status)) throw new Error(msg || item.app + ' couldn’t finish the import');
      ok = true;
      const n = plan.files.length;
      note = (/completed/i.test(status) ? 'Imported ' : 'Started importing ') + (n === 1 ? 'the file' : n + ' files') + ' into ' + item.app + ' as ' + item.what + '.';
      st.acted[item.downloadId] = Date.now();
    } catch (e) { note = 'Couldn’t fix the import: ' + e.message + (cfg().mode === 'remove' ? ' It will be removed instead.' : ''); }
    const entry = { at: Date.now(), ok, fixed: ok, app: item.app, svc: item.svc, title: item.title, what: item.what, reason: item.reason, label: ok ? 'Import fixed' : item.label, detail: item.detail, note, how };
    st.log.unshift(entry); st.log = st.log.slice(0, 200); save();
    if (ok) d.notify('jobs', '🛡️ Download guard fixed an import', item.what + ': ' + note, 'good');
    return entry;
  }

  /* ---------- one pass ---------- */
  let current = null;
  async function run (why) {
    if (running) { if (why !== 'manual') return last; try { await current; } catch (_) {} }
    running = true;
    current = pass(why);
    return current;
  }
  async function pass (why) {
    const c = cfg(), now = Date.now(), flagged = [];
    try {
      if (c.mode === 'off') { last = Object.assign({}, last, { at: now, flagged: [], off: true }); return last; }
      const sabCfg = d.readConfig().sab || {};
      if (!sabCfg.url || !sabCfg.apiKey) { last = { at: now, sab: { ok: false, error: 'SABnzbd isn’t set up' }, arrs: {}, flagged: [], watching: 0 }; return last; }
      const q = await d.sabCall('queue', '&limit=500');
      const sab = q.ok ? { ok: true } : { ok: false, error: q.message };
      const slots = q.ok && q.data && q.data.queue ? (q.data.queue.slots || []) : [];
      // what Radarr and Sonarr are waiting for, by download id
      const byId = new Map(), arrs = {};
      for (const svc of Object.keys(APPS)) {
        if (!arrCfg(svc)) continue;
        try {
          const recs = await arrQueue(svc);
          arrs[svc] = { ok: true, count: recs.length };
          for (const r of recs) {
            if (!r.downloadId || String(r.protocol || 'usenet').toLowerCase() !== 'usenet') continue;
            const k = String(r.downloadId).toLowerCase();
            const e = byId.get(k) || { svc, recs: [] }; e.recs.push(r); byId.set(k, e);
          }
        } catch (e) { arrs[svc] = { ok: false, error: e.message }; }
      }
      const inSab = new Map(slots.map(s => [String(s.nzo_id).toLowerCase(), s]));
      const seenNow = {};
      const consider = async (k, entry, slot, verdict) => {
        if (!verdict || st.acted[k] || st.ignored[k]) return;
        const R = REASONS[verdict.reason];
        const key = k + '|' + verdict.reason;
        const first = st.seen[key] || now; seenNow[key] = first;
        const waitMs = R.immediate ? 0 : c.graceMinutes * 60000;
        const due = now - first >= waitMs;
        const title = slot ? slot.filename : (entry.recs[0].title || '');
        const item = { downloadId: k, nzo: slot ? slot.nzo_id : (entry.recs[0].downloadId || k), svc: entry.svc, app: APPS[entry.svc], title, reason: verdict.reason, label: R.label, detail: verdict.detail, firstSeen: first,
          what: entry.svc === 'sonarr' ? whatSonarr(entry.recs) : whatRadarr(entry.recs), enabled: !!c.checks[verdict.reason], removesAt: c.mode === 'remove' && c.checks[verdict.reason] ? first + waitMs : 0, inSab: !!slot, percent: slot ? Number(slot.percentage) || 0 : 100 };
        if (verdict.fix) {
          plans.set(k, verdict.fix);
          if (c.mode === 'remove') { const e = await fix(item, verdict.fix, why === 'manual' ? 'check' : 'auto'); if (e.ok) return; item.fixError = e.note; }
          else item.fix = { summary: verdict.fix.summary, count: verdict.fix.files.length };
        }
        if (c.mode === 'remove' && c.checks[verdict.reason] && due) await remove(item, why === 'manual' ? 'check' : 'auto');
        else flagged.push(item);
      };
      let watching = 0;
      for (const [k, entry] of byId) {
        const slot = inSab.get(k);
        let verdict = null;
        try {
          // 1) SABnzbd: password-protected, and what's in the download
          if (slot && /ENCRYPTED/i.test([].concat(slot.labels || []).join(' ') + ' ' + (slot.filename || ''))) verdict = { reason: 'encrypted', detail: 'SABnzbd found a password-protected archive, so it can’t be unpacked.' };
          if (!verdict && slot) verdict = judgeFiles(await filesOf(slot.nzo_id));
          // 2) the name, as Radarr/Sonarr read it
          if (!verdict && slot && slot.filename) verdict = await judgeName(entry.svc, String(slot.filename).replace(/^ENCRYPTED \/ /i, ''), entry.recs);
        } catch (e) { /* a check that couldn't run is skipped this time */ }
        // 3) what Radarr/Sonarr say about it once it's downloaded
        if (!verdict) {
          // (failed downloads are left to Radarr/Sonarr's own failed-download handling)
          const r = entry.recs.find(x => /warning|error/i.test(x.trackedDownloadStatus || '') && /^(importBlocked|importPending|downloading)$/i.test(x.trackedDownloadState || '') && (x.statusMessages || []).length);
          if (r) {
            // the group titles are usually just the release or file name: quote the messages, fall back to titles
            let msgs = []; for (const g of r.statusMessages || []) for (const m of g.messages || []) msgs.push(String(m));
            if (!msgs.length) msgs = (r.statusMessages || []).map(g => String(g.title || '')).filter(Boolean);
            let reason = classify(msgs);
            // while it's still downloading, only a specific problem counts (not "download client unavailable" and the like)
            if (reason === 'importBlocked' && /^downloading$/i.test(r.trackedDownloadState || '')) reason = '';
            if (reason) verdict = { reason, detail: APPS[entry.svc] + ' says: ' + [...new Set(msgs)].slice(0, 3).join(' · ').slice(0, 400) };
            // downloaded but blocked over the name: see whether Radarr/Sonarr can import the files once told what they are
            if (verdict && (reason === 'wrongName' || reason === 'importBlocked') && c.fixImports && /^(importBlocked|importPending)$/i.test(r.trackedDownloadState || '') && !st.fixTried[k] && !st.acted[k] && !st.ignored[k]) {
              try { verdict.fix = await planFix(entry.svc, entry.recs); } catch (_) { /* couldn't ask: it's handled as before */ }
            }
          }
        }
        await consider(k, entry, slot, verdict);
        if (slot && !st.acted[k]) watching++;   // still in SABnzbd after this check
      }
      st.seen = seenNow;   // a problem that went away starts its grace period over
      save();
      last = { at: now, sab, arrs, flagged, watching, why: why || 'auto' };
      return last;
    } catch (e) { last = Object.assign({}, last, { at: now, error: e.message }); return last; }
    finally { running = false; }
  }
  const se = e => e ? 'S' + String(e.seasonNumber).padStart(2, '0') + 'E' + String(e.episodeNumber).padStart(2, '0') : '';
  function whatSonarr (recs) { const s = recs[0].series; const eps = recs.map(r => r.episode).filter(Boolean); return (s ? s.title : 'A show') + (eps.length ? ' · ' + (eps.length > 2 ? se(eps[0]) + '–' + se(eps[eps.length - 1]) : eps.map(se).join(', ')) : ''); }
  function whatRadarr (recs) { const m = recs[0].movie; return m ? m.title + (m.year ? ' (' + m.year + ')' : '') : 'A movie'; }

  /* ---------- removing ---------- */
  async function remove (item, how) {
    const c = cfg();
    let ok = true, note = '';
    try {
      if (c.action === 'delete') {
        const r = item.inSab ? await d.sabCall('queue', '&name=delete&value=' + encodeURIComponent(item.nzo) + '&del_files=1') : await d.sabCall('history', '&name=delete&value=' + encodeURIComponent(item.nzo) + '&del_files=1');
        if (!r.ok) throw new Error(r.message);
        note = 'Deleted from SABnzbd.';
      } else {
        const recs = (await arrQueue(item.svc)).filter(r => String(r.downloadId || '').toLowerCase() === item.downloadId);
        if (!recs.length) throw new Error(item.app + ' isn’t waiting for it any more');
        const qs = '?removeFromClient=true&blocklist=true&skipRedownload=false&changeCategory=false';
        try { await arr(item.svc, 'DELETE', '/api/v3/queue/bulk' + qs, { ids: recs.map(r => r.id) }); }
        catch (e) { if (e.status !== 404 && e.status !== 405) throw e; for (const r of recs) await arr(item.svc, 'DELETE', '/api/v3/queue/' + r.id + qs); }
        note = 'Removed from SABnzbd, blocklisted in ' + item.app + ', and ' + item.app + ' is looking for another release.';
      }
    } catch (e) { ok = false; note = 'Couldn’t remove it: ' + e.message; }
    if (ok) st.acted[item.downloadId] = Date.now();
    const entry = { at: Date.now(), ok, app: item.app, svc: item.svc, title: item.title, what: item.what, reason: item.reason, label: item.label, detail: item.detail, note, how };
    st.log.unshift(entry); st.log = st.log.slice(0, 200);
    for (const k of Object.keys(st.acted)) if (Date.now() - st.acted[k] > 30 * 86400000) delete st.acted[k];
    for (const k of Object.keys(st.fixTried)) if (Date.now() - st.fixTried[k] > 30 * 86400000) delete st.fixTried[k];
    save();
    if (ok) d.notify('jobs', '🛡️ Download guard removed a download', item.what + ': ' + item.label.toLowerCase() + '. ' + item.detail + ' ' + note, 'warn');
    return entry;
  }

  setInterval(() => { run('auto').catch(() => {}); }, TICK_MS).unref();
  setTimeout(() => { run('auto').catch(() => {}); }, Math.min(15000, TICK_MS)).unref();

  /* ---------- API ---------- */
  async function handle (req, res, u, me) {
    const p = u.pathname;
    if (!me || me.role !== 'admin') return d.sendJSON(res, 403, { message: 'Admins only' });
    try {
      if (p === '/api/admin/guard' && req.method === 'GET') {
        const c = cfg();
        return d.sendJSON(res, 200, { settings: c, reasons: REASONS, last, log: st.log.slice(0, 100), ignored: Object.keys(st.ignored).length,
          ready: { sab: !!((d.readConfig().sab || {}).url), radarr: !!arrCfg('radarr'), sonarr: !!arrCfg('sonarr') }, tickSeconds: Math.round(TICK_MS / 1000) });
      }
      if (req.method !== 'POST') return false;
      let b = {}; try { b = JSON.parse((await d.readBody(req)) || '{}'); } catch (_) {}
      if (p === '/api/admin/guard/run') { filesCache.clear(); parseCache.clear(); return d.sendJSON(res, 200, await run('manual')); }
      if (p === '/api/admin/guard/remove') {
        const k = String(b.downloadId || '').toLowerCase();
        const item = (last.flagged || []).find(x => x.downloadId === k);
        if (!item) return d.sendJSON(res, 404, { message: 'That download isn’t flagged any more' });
        const e = await remove(item, me.username);
        last.flagged = last.flagged.filter(x => x.downloadId !== k);
        return d.sendJSON(res, e.ok ? 200 : 400, e.ok ? e : { message: e.note });
      }
      if (p === '/api/admin/guard/fix') {
        const k = String(b.downloadId || '').toLowerCase();
        const item = (last.flagged || []).find(x => x.downloadId === k), plan = plans.get(k);
        if (!item || !plan) return d.sendJSON(res, 404, { message: 'That import can’t be fixed any more' });
        const e = await fix(item, plan, me.username);
        if (e.ok) last.flagged = last.flagged.filter(x => x.downloadId !== k);
        else { item.fix = null; item.fixError = e.note; }
        return d.sendJSON(res, e.ok ? 200 : 400, e.ok ? e : { message: e.note });
      }
      if (p === '/api/admin/guard/ignore') {
        const k = String(b.downloadId || '').toLowerCase(); if (!k) return d.sendJSON(res, 400, { message: 'Which download?' });
        st.ignored[k] = Date.now(); save();
        last.flagged = (last.flagged || []).filter(x => x.downloadId !== k);
        return d.sendJSON(res, 200, { ok: true });
      }
      if (p === '/api/admin/guard/settings') {
        const c = d.readConfig(), cur = cfg();
        if (['off', 'report', 'remove'].includes(b.mode)) cur.mode = b.mode;
        if (['blocklist', 'delete'].includes(b.action)) cur.action = b.action;
        if (b.graceMinutes != null && [2, 5, 10, 15, 30, 60, 120].includes(Number(b.graceMinutes))) cur.graceMinutes = Number(b.graceMinutes);
        if (b.fixImports != null) cur.fixImports = !!b.fixImports;
        if (b.checks && typeof b.checks === 'object') for (const k of Object.keys(REASONS)) if (b.checks[k] != null) cur.checks[k] = !!b.checks[k];
        c.downloadGuard = cur; d.writeConfig(c);
        return d.sendJSON(res, 200, { ok: true, settings: cur });
      }
      return false;
    } catch (e) { return d.sendJSON(res, e.status || 400, { message: e.message }); }
  }
  return { handle, run, classify, judgeFiles };
}

module.exports = { createDownloadGuard, classify, REASONS };
