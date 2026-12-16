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
  let st = null;
  const load = () => {
    if (st) return st;
    try { st = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { st = {}; }
    if (!st.movies || typeof st.movies !== 'object') st.movies = {};
    return st;
  };
  const save = () => { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(st)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { if (d.log) d.log('kept movies: ' + e.message); } };
  let version = 0;   // bumps on every change, so callers can drop their caches
  const changed = () => { version++; save(); if (d.onChange) { try { d.onChange(); } catch (_) {} } };

  // movies: Radarr's own movie objects (with movieFile), as they were just before removal
  function add (movies, who) {
    const s = load(); let n = 0;
    for (const m of movies || []) {
      if (!m || !m.tmdbId) continue;
      s.movies[String(m.tmdbId)] = {
        tmdbId: Number(m.tmdbId), imdbId: m.imdbId || '', title: m.title || '', sortTitle: m.sortTitle || m.title || '', year: Number(m.year) || 0,
        path: m.path || '', rootFolderPath: m.rootFolderPath || '', images: poster(m.images), genres: Array.isArray(m.genres) ? m.genres.slice(0, 4) : [],
        added: m.added || '', runtime: Number(m.runtime) || 0, overview: String(m.overview || '').slice(0, 600),
        movieFile: slimFile(m.movieFile), keptAt: Date.now(), keptBy: who || '', radarrId: m.id || null
      };
      n++;
    }
    if (n) changed();
    return n;
  }
  function remove (tmdbIds) {
    const s = load(); let n = 0;
    for (const id of tmdbIds || []) if (s.movies[String(id)]) { delete s.movies[String(id)]; n++; }
    if (n) changed();
    return n;
  }
  const list = () => Object.values(load().movies).sort((a, b) => String(a.sortTitle).localeCompare(String(b.sortTitle)) || a.year - b.year);
  const count = () => Object.keys(load().movies).length;
  function find (q) {
    const s = load();
    if (q.tmdbId && s.movies[String(q.tmdbId)]) return s.movies[String(q.tmdbId)];
    const imdb = String(q.imdbId || '').toLowerCase();
    if (imdb) { const hit = Object.values(s.movies).find(m => String(m.imdbId).toLowerCase() === imdb); if (hit) return hit; }
    return null;
  }
  // drop the ones Radarr has again (added back by hand or by a list): Radarr tracks them from now on
  function sync (radarrItems) {
    const s = load(); if (!Object.keys(s.movies).length) return 0;
    const back = [];
    for (const x of radarrItems || []) {
      if (x && x.tmdbId && s.movies[String(x.tmdbId)]) back.push(x.tmdbId);
      else if (x && x.imdbId) { const hit = Object.values(s.movies).find(m => m.imdbId && m.imdbId.toLowerCase() === String(x.imdbId).toLowerCase()); if (hit) back.push(hit.tmdbId); }
    }
    return back.length ? remove(back) : 0;
  }
  // the record looking like a Radarr movie, for the parts of MEDIARR that read Radarr's movies
  function asRadarrItem (m) {
    if (!m) return null;
    return { id: null, kept: true, keptAt: m.keptAt, title: m.title, sortTitle: m.sortTitle, year: m.year, tmdbId: m.tmdbId, imdbId: m.imdbId,
      path: m.path, rootFolderPath: m.rootFolderPath, images: m.images, genres: m.genres, added: m.added, runtime: m.runtime, overview: m.overview,
      monitored: false, hasFile: !!m.movieFile, sizeOnDisk: m.movieFile ? m.movieFile.size : 0, movieFile: m.movieFile, status: 'released' };
  }
  return { add, remove, list, count, find, sync, asRadarrItem, version: () => version };
}

module.exports = { createKeptMovies, slimFile };
