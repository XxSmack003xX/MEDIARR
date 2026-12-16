'use strict';
/*
 * Kept movies (v2.30): movies that "Clean up finished movies" took off Radarr's list. Their files stay on disk, so
 * MEDIARR keeps a record of each (ids, title, folder, the movie file Radarr had) and treats them as still in the
 * library: search shows them as added, the Movies page lists them, and their details page can play them.
 * A movie that's added to Radarr again is dropped from here, since Radarr has it again.
 *   kept-movies.json in the data folder: { movies: { "<tmdbId>": record } }
 */
const fs = require('fs');
const path = require('path');

// only what playback and the pages use from Radarr's movie file (the full one carries a lot more)
function slimFile (f) {
  if (!f) return null;
  return {
    id: f.id || null, relativePath: f.relativePath || '', path: f.path || '', size: Number(f.size) || 0, dateAdded: f.dateAdded || '',
    quality: f.quality || null, releaseGroup: f.releaseGroup || '', edition: f.edition || '', sceneName: f.sceneName || '',
    languages: f.languages || (f.language ? [f.language] : []), mediaInfo: f.mediaInfo || null
  };
}
function poster (images) {
  const list = Array.isArray(images) ? images : [];
  const p = list.find(i => i && i.coverType === 'poster') || list[0];
  return p ? [{ coverType: 'poster', remoteUrl: p.remoteUrl || '', url: '' }] : [];
}

function createKeptMovies (d) {
  const FILE = path.join(d.dataDir, 'kept-movies.json');
  const SAVE_MS = Number(process.env.MEDIARR_KEPT_SAVE_MS) || 2000;
  // Libraries can be big (40,000+ kept movies), so (2.30.1): lookups go through indexes, never a scan of every record;
  // the sorted list is built once per change; the file is written at most every couple of seconds, not per change.
  let st = null, byImdb = null, sorted = null;
  const load = () => {
    if (st) return st;
    try { st = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { st = {}; }
    if (!st.movies || typeof st.movies !== 'object') st.movies = {};
    // records from 2.30.0 carried the overview and genres; nothing uses them, and at 40,000 movies they add up
    for (const k of Object.keys(st.movies)) { const m = st.movies[k]; if (m.overview != null || m.genres != null) { delete m.overview; delete m.genres; slimmed = true; } }
    byImdb = new Map();
    for (const k of Object.keys(st.movies)) { const m = st.movies[k]; if (m.imdbId) byImdb.set(String(m.imdbId).toLowerCase(), k); }
    if (slimmed) scheduleSave();
    return st;
  };
  let slimmed = false, saveTimer = null, saving = false, again = false;
  function writeNow () {
    if (saving) { again = true; return; }
    saving = true;
    let data;
    try { data = JSON.stringify(st); } catch (e) { saving = false; if (d.log) d.log('kept movies: ' + e.message); return; }
    fs.writeFile(FILE + '.tmp', data, e => {
      if (!e) { try { fs.renameSync(FILE + '.tmp', FILE); } catch (e2) { if (d.log) d.log('kept movies: ' + e2.message); } }
      else if (d.log) d.log('kept movies: ' + e.message);
      saving = false;
      if (again) { again = false; scheduleSave(); }
    });
  }
  function scheduleSave () { if (saveTimer) return; saveTimer = setTimeout(() => { saveTimer = null; writeNow(); }, SAVE_MS); if (saveTimer.unref) saveTimer.unref(); }
  // written straight away when MEDIARR stops, so nothing from the last couple of seconds is lost
  function flush () { if (!saveTimer && !again) return; clearTimeout(saveTimer); saveTimer = null; again = false; try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(st)); fs.renameSync(FILE + '.tmp', FILE); } catch (_) {} }
  process.once('exit', flush);   // and from MEDIARR's own shutdown (SIGTERM/SIGINT)
  let version = 0;   // bumps on every change, so callers can drop their caches
  const changed = () => { version++; sorted = null; scheduleSave(); if (d.onChange) { try { d.onChange(); } catch (_) {} } };

  // movies: Radarr's own movie objects (with movieFile), as they were just before removal
  function add (movies, who) {
    const s = load(); let n = 0;
    for (const m of movies || []) {
      if (!m || !m.tmdbId) continue;
      s.movies[String(m.tmdbId)] = {
        tmdbId: Number(m.tmdbId), imdbId: m.imdbId || '', title: m.title || '', sortTitle: m.sortTitle || m.title || '', year: Number(m.year) || 0,
        path: m.path || '', rootFolderPath: m.rootFolderPath || '', images: poster(m.images),
        added: m.added || '', runtime: Number(m.runtime) || 0,
        movieFile: slimFile(m.movieFile), keptAt: Date.now(), keptBy: who || '', radarrId: m.id || null
      };
      if (m.imdbId) byImdb.set(String(m.imdbId).toLowerCase(), String(m.tmdbId));
      n++;
    }
    if (n) changed();
    return n;
  }
  function remove (tmdbIds) {
    const s = load(); let n = 0;
    for (const id of tmdbIds || []) { const m = s.movies[String(id)]; if (m) { if (m.imdbId) byImdb.delete(String(m.imdbId).toLowerCase()); delete s.movies[String(id)]; n++; } }
    if (n) changed();
    return n;
  }
  // sorted once per change; callers must not change it
  const list = () => sorted || (sorted = Object.values(load().movies).sort((a, b) => (a.sortTitle < b.sortTitle ? -1 : a.sortTitle > b.sortTitle ? 1 : 0) || a.year - b.year));
  const count = () => Object.keys(load().movies).length;
  function find (q) {
    const s = load();
    if (q.tmdbId && s.movies[String(q.tmdbId)]) return s.movies[String(q.tmdbId)];
    const imdb = String(q.imdbId || '').toLowerCase();
    if (imdb && byImdb.has(imdb)) return s.movies[byImdb.get(imdb)] || null;
    return null;
  }
  // drop the ones Radarr has again (added back by hand or by a list): Radarr tracks them from now on
  function sync (radarrItems) {
    const s = load(); if (!Object.keys(s.movies).length) return 0;
    const back = [];
    for (const x of radarrItems || []) {
      if (!x) continue;
      if (x.tmdbId && s.movies[String(x.tmdbId)]) back.push(x.tmdbId);
      else if (x.imdbId) { const k = byImdb.get(String(x.imdbId).toLowerCase()); if (k) back.push(k); }
    }
    return back.length ? remove(back) : 0;
  }
  // the record looking like a Radarr movie, for the parts of MEDIARR that read Radarr's movies
  function asRadarrItem (m) {
    if (!m) return null;
    return { id: null, kept: true, keptAt: m.keptAt, title: m.title, sortTitle: m.sortTitle, year: m.year, tmdbId: m.tmdbId, imdbId: m.imdbId,
      path: m.path, rootFolderPath: m.rootFolderPath, images: m.images, genres: [], added: m.added, runtime: m.runtime, overview: '',
      monitored: false, hasFile: !!m.movieFile, sizeOnDisk: m.movieFile ? m.movieFile.size : 0, movieFile: m.movieFile, status: 'released' };
  }
  return { add, remove, list, count, find, sync, asRadarrItem, flush, version: () => { load(); return version; } };
}

module.exports = { createKeptMovies, slimFile };
