'use strict';
/*
 * Netflix titles (v2.34): reads the release calendar of Netflix's media site (https://media.netflix.com/en/) and adds
 * the titles to Radarr (films, stand-up) and Sonarr (series).
 *
 * The site gives a title, its categories, its Netflix date and a Netflix id: no year and no IMDb/TMDB/TVDB id. Many
 * names are common ("Revenge", "The Twin"), so the first search result can't be trusted. A title is matched when the
 * name is the same AND something else agrees: the year, the release date, or Netflix as the studio or network. Only
 * sure matches are added automatically; for the others the settings list offers the possible ones to choose from.
 *
 * Automatic adding is off until it's turned on. A title that was added or was already there is remembered, so one
 * that's later removed from Radarr/Sonarr isn't added again.
 * API: /api/admin/netflix (admins). State: netflix.json in the data folder.
 */
const fs = require('fs');
const path = require('path');

const SITE = 'https://media.netflix.com';
const PAGE = 20;                       // the most the site allows per request
const MAX_PAGES = 30;
const CALENDAR_TTL = 15 * 60000;
const SURE_TTL = 7 * 864e5, OTHER_TTL = 12 * 3600000;
const KEEP_MS = 400 * 864e5;
const RETRY_MS = 3600000;
const DEFAULTS = { enabled: false, country: 'US', movies: true, series: true, documentary: true, reality: true, standUp: true, kids: true,
  daysAhead: 30, daysBack: 7, everyHours: 12, maxPerRun: 20, monitor: 'all' };
const COUNTRIES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CO CR CU CV CW CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ ' +
  'OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ ' +
  'UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

const QUERY = 'query NewOnNetflix($startDate: String!, $endDate: String!, $locale: String!, $country: String!, $titleCategories: [String!], $after: String, $limit: Int = 20) {' +
  ' search(first: $limit, after: $after, locale: $locale, country: $country, sort: earliestStartDates,' +
  ' filters: {category: titles, titleCategories: $titleCategories, startDate: {gte: $startDate, lte: $endDate}, launchDateFormats: [full, day, month]}) {' +
  ' totalCount pageInfo { hasNextPage endCursor } edges { node { __typename ... on NetflixOriginal { id title titleCategories launchDate launchDateFormat } } } } }';

/* ---------- matching (pure) ---------- */
function norm (s) {
  return String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
// Sonarr tells same-named shows apart as "Title (2026)" or "Title (US)"
const bare = s => String(s || '').replace(/\s*\((?:(?:19|20)\d{2}|[A-Z]{2})\)\s*$/, '');
function namesOf (x) {
  const alt = (Array.isArray(x.alternateTitles) ? x.alternateTitles : []).map(a => typeof a === 'string' ? a : (a && a.title) || '');
  return [x.title, bare(x.title), x.originalTitle].concat(alt).map(norm).filter(Boolean);
}
const dayMs = v => { const t = Date.parse(String(v || '').slice(0, 10) + 'T00:00:00Z'); return Number.isFinite(t) ? t : 0; };
const daysApart = (a, b) => { const x = dayMs(a), y = dayMs(b); return x && y ? Math.abs(x - y) / 864e5 : Infinity; };
const yearOf = x => Number(x.year) || Number(String(x.firstAired || '').slice(0, 4)) || 0;

/* → { status: 'sure'|'unsure'|'none', pick, candidates }
   One candidate has to stand out: by release date, then by Netflix as studio/network, then by year. */
function matchTitle (item, results) {
  const movie = item.kind === 'movie', ly = Number(item.date.slice(0, 4));
  const want = norm(item.title), wantBare = norm(bare(item.title));
  const idOf = x => movie ? x.tmdbId : x.tvdbId;
  const list = [], seen = new Set();
  for (const x of results || []) { const id = x && idOf(x); if (id && !seen.has(id)) { seen.add(id); list.push(x); } }
  const same = list.filter(x => { const n = namesOf(x); return n.includes(want) || n.includes(wantBare); });
  const isNetflix = x => /netflix/i.test(String((movie ? x.studio : x.network) || ''));
  const near = x => { const y = yearOf(x); return !!y && Math.abs(y - ly) <= 1; };
  const dates = x => movie ? [x.digitalRelease, x.inCinemas] : [x.firstAired];
  const onDate = x => dates(x).some(v => daysApart(v, item.date) <= 7);
  const notLater = x => { const y = yearOf(x); return !y || y <= ly + 1; };
  let pick = null;
  const only = f => { if (pick) return; const l = same.filter(f); if (l.length === 1) pick = l[0]; };
  if (movie) {
    only(x => near(x) && onDate(x));
    only(x => near(x) && isNetflix(x));
    // one film of that name around that year, unless its own digital release says it's another film
    if (!pick) {
      const l = same.filter(near);
      if (l.length === 1 && !(l[0].digitalRelease && daysApart(l[0].digitalRelease, item.date) > 90)) pick = l[0];
    }
  } else {
    // a new show starts on that date; a returning one is a Netflix show of any age
    only(onDate);
    only(x => isNetflix(x) && notLater(x));
    only(x => isNetflix(x) && near(x));
    if (!pick && !same.some(isNetflix)) only(near);
  }
  if (pick) return { status: 'sure', pick, candidates: [] };
  const rank = x => (same.includes(x) ? 8 : 0) + (isNetflix(x) ? 4 : 0) + (near(x) ? 2 : 0);
  const cands = list.map((x, i) => ({ x, i, r: rank(x) })).filter(c => c.r >= 4 || (c.r && namesOf(c.x).some(n => n.includes(want) || want.includes(n))))
    .sort((a, b) => b.r - a.r || a.i - b.i).slice(0, 6).map(c => c.x);
  return { status: cands.length ? 'unsure' : 'none', pick: null, candidates: cands };
}

function createNetflixTitles (d) {
  const FILE = path.join(d.dataDir, 'netflix.json');
  const base = String(process.env.MEDIARR_NETFLIX_URL || SITE).replace(/\/+$/, '');
  let st = null;
  function state () {
    if (st) return st;
    try { st = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { st = {}; }
    for (const k of ['matches', 'done', 'skipped']) if (!st[k] || typeof st[k] !== 'object') st[k] = {};
    if (!Array.isArray(st.log)) st.log = [];
    return st;
  }
  function save () {
    try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(state())); fs.renameSync(FILE + '.tmp', FILE); }
    catch (e) { d.log('netflix titles: could not save (' + e.message + ')'); }
  }
  const settings = () => Object.assign({}, DEFAULTS, d.readConfig().netflix || {});
  const clamp = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
  function saveSettings (b) {
    const cur = d.readConfig(), c = Object.assign({}, DEFAULTS, cur.netflix || {});
    for (const k of ['enabled', 'movies', 'series', 'documentary', 'reality', 'standUp', 'kids']) if (typeof b[k] === 'boolean') c[k] = b[k];
    if (COUNTRIES.includes(b.country)) c.country = b.country;
    if (b.monitor === 'all' || b.monitor === 'future') c.monitor = b.monitor;
    if (b.daysAhead != null) c.daysAhead = clamp(b.daysAhead, 0, 180, c.daysAhead);
    if (b.daysBack != null) c.daysBack = clamp(b.daysBack, 0, 60, c.daysBack);
    if (b.everyHours != null) c.everyHours = clamp(b.everyHours, 1, 168, c.everyHours);
    if (b.maxPerRun != null) c.maxPerRun = clamp(b.maxPerRun, 1, 100, c.maxPerRun);
    cur.netflix = c; d.writeConfig(cur);
    return c;
  }
  function addLog (icon, title, msg, kind) {
    const s = state(); s.log.unshift({ ts: Date.now(), icon, title: title || '', msg: msg || '', kind: kind || '' });
    if (s.log.length > 200) s.log.length = 200;
  }

  /* ---------- the calendar ---------- */
  const iso = t => new Date(t).toISOString().slice(0, 10);
  async function fetchPage (vars) {
    const body = Buffer.from(JSON.stringify({ operationName: 'NewOnNetflix', variables: vars, query: QUERY }));
    let up;
    try {
      up = await d.upstream(base + '/graphql', { method: 'POST', body, timeout: 30000, headers: { 'Content-Type': 'application/json', Accept: 'application/json',
        'Content-Length': body.length, 'User-Agent': 'Mozilla/5.0 (compatible; MEDIARR/1.0)' } });
    } catch (e) { throw new Error('Could not reach media.netflix.com (' + e.message + ')'); }
    if (up.status === 403 || up.status === 429) throw new Error('media.netflix.com refused the request (HTTP ' + up.status + '). Try again later.');
    if (up.status >= 400) throw new Error('media.netflix.com answered HTTP ' + up.status);
    let j; try { j = JSON.parse(up.body.toString('utf8')); } catch (_) { throw new Error('media.netflix.com sent something that isn’t its release list. The site may have changed.'); }
    const s = j && j.data && j.data.search;
    if (!s || !Array.isArray(s.edges)) throw new Error('media.netflix.com’s release list has changed: ' + String((j && j.errors && j.errors[0] && j.errors[0].message) || 'unexpected answer').slice(0, 160));
    return s;
  }
  function toItem (n) {
    const cats = (Array.isArray(n.titleCategories) ? n.titleCategories : []).map(String);
    const date = String(n.launchDate || '').slice(0, 10), title = String(n.title || '').replace(/\s+/g, ' ').trim();
    if (!/^\d+$/.test(String(n.id || '')) || !title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    return { id: String(n.id), title, cats, kind: cats.includes('series') ? 'series' : 'movie', date, exact: /^LL/.test(String(n.launchDateFormat || 'LL')),
      url: SITE + '/en/only-on-netflix/' + n.id };
  }
  let cal = { key: '', at: 0, items: [] }, calRun = null;
  function calendar (fresh) {
    const c = settings(), startDate = iso(Date.now() - c.daysBack * 864e5), endDate = iso(Date.now() + c.daysAhead * 864e5);
    const key = [c.country, startDate, endDate].join('|');
    if (!fresh && cal.key === key && Date.now() - cal.at < CALENDAR_TTL) return Promise.resolve(cal.items);
    if (calRun && calRun.key === key) return calRun.p;
    const p = (async () => {
      const items = new Map(); let after = null;
      for (let i = 0; i < MAX_PAGES; i++) {
        const s = await fetchPage(Object.assign({ limit: PAGE, country: c.country, locale: 'en', startDate, endDate, titleCategories: [] }, after ? { after } : {}));
        for (const e of s.edges) { const it = e && e.node && toItem(e.node); if (it && !items.has(it.id)) items.set(it.id, it); }
        const next = s.pageInfo && s.pageInfo.hasNextPage && s.pageInfo.endCursor;
        if (!next || next === after) break;
        after = next;
      }
      cal = { key, at: Date.now(), items: [...items.values()] };
      return cal.items;
    })().finally(() => { calRun = null; });
    calRun = { key, p };
    return p;
  }
  function wanted (it, c) {
    if (it.kind === 'movie' ? !c.movies : !c.series) return false;
    if (it.cats.includes('documentary') && !c.documentary) return false;
    if (it.cats.includes('reality') && !c.reality) return false;
    if (it.cats.includes('stand_up') && !c.standUp) return false;
    if (it.cats.includes('kids') && !c.kids) return false;
    return true;
  }

  /* ---------- matching against Radarr / Sonarr's own search ---------- */
  const svcOf = it => it.kind === 'movie' ? 'radarr' : 'sonarr';
  const appOf = it => it.kind === 'movie' ? 'Radarr' : 'Sonarr';
  const ready = it => { const a = d.readConfig()[svcOf(it)] || {}; return !!(a.url && a.apiKey); };
  const slim = (x, kind) => ({ id: String(kind === 'movie' ? x.tmdbId : x.tvdbId), title: String(x.title || ''), year: yearOf(x) || '', from: String((kind === 'movie' ? x.studio : x.network) || '') });
  function cached (it) {
    const m = state().matches[it.id];
    // a moved date or a changed name can change the answer
    if (!m || m.title !== it.title || m.kind !== it.kind || (m.status !== 'sure' && m.date !== it.date)) return null;
    return Date.now() - m.at < (m.status === 'sure' ? SURE_TTL : OTHER_TTL) ? m : null;
  }
  async function matchOne (it) {
    const terms = it.kind === 'movie' ? [it.title, it.title + ' ' + it.date.slice(0, 4)] : [it.title];
    let all = [], best = null;
    for (const t of terms) {
      const r = await d.lookup(svcOf(it), encodeURIComponent(t));
      if (!r.ok) throw new Error(appOf(it) + '’s search didn’t answer');
      all = all.concat(r.items || []);
      best = matchTitle(it, all);
      if (best.status === 'sure') break;
    }
    const m = { at: Date.now(), title: it.title, kind: it.kind, date: it.date, status: best.status, pick: best.pick ? slim(best.pick, it.kind) : null, candidates: best.candidates.map(x => slim(x, it.kind)) };
    state().matches[it.id] = m;
    return m;
  }
  const failed = new Map();            // title id → why its search failed (this run only)
  let queue = [], active = 0, idle = [];
  function pump () {
    while (active < 3 && queue.length) {
      const it = queue.shift(); active++;
      matchOne(it).then(() => failed.delete(it.id), e => failed.set(it.id, { at: Date.now(), message: e.message }))
        .finally(() => { active--; if (!active && !queue.length) { save(); const w = idle; idle = []; w.forEach(f => f()); } else pump(); });
    }
  }
  // look up everything that has no answer yet; resolves when all are done
  function matchAll (items, retry) {
    const inQueue = new Set(queue.map(x => x.id));
    for (const it of items) {
      const f = failed.get(it.id);
      if (!ready(it) || cached(it) || inQueue.has(it.id) || (f && !retry && Date.now() - f.at < 60000)) continue;
      queue.push(it);
    }
    if (!queue.length && !active) return Promise.resolve();
    const p = new Promise(r => idle.push(r)); pump();
    return p;
  }

  /* ---------- adding ---------- */
  async function add (it, pick, me, req) {
    const c = settings(), movie = it.kind === 'movie', out = it.date <= iso(Date.now());
    const b = movie ? { type: 'movie', title: pick.title, year: pick.year || undefined, tmdbId: pick.id, search: out }
      : { type: 'series', title: pick.title, year: pick.year || undefined, tvdbId: pick.id, monitor: c.monitor, search: c.monitor === 'all' };
    const r = await d.addToArr(b, me || null, req || null, { quiet: !me });
    return Object.assign({ item: r.item }, r.body || {});
  }
  const remember = (it, how) => { state().done[it.id] = { at: Date.now(), how }; };

  let running = false;
  async function run (manual) {
    if (running) return { ok: false, message: 'A check is already running' };
    const c = settings();
    if (!c.enabled && !manual) return { ok: false, message: 'off' };
    running = true;
    const s = state(), sum = { ok: true, listed: 0, added: 0, have: 0, unsure: 0, notFound: 0, failed: 0, left: 0 };
    s.lastTry = Date.now();
    try {
      const items = (await calendar(true)).filter(it => wanted(it, c) && !s.skipped[it.id]);
      sum.listed = items.length;
      const apps = [...new Set(items.map(svcOf))], ids = {};
      if (items.length && !items.some(ready)) throw new Error('Set up Radarr or Sonarr in Settings first');
      for (const svc of apps) {
        ids[svc] = await d.libraryIds(svc);
        if (ids[svc].configured && ids[svc].error) throw new Error('Could not read the library from ' + (svc === 'radarr' ? 'Radarr' : 'Sonarr'));
      }
      const todo = items.filter(it => ready(it) && !s.done[it.id]);
      sum.have += items.filter(it => s.done[it.id]).length;
      await matchAll(todo, true);
      for (const it of todo) {
        const m = cached(it), before = s.matches[it.id];
        if (!m) { sum.failed++; addLog('⚠', it.title, (failed.get(it.id) || {}).message || 'could not be looked up', it.kind); continue; }
        if (m.status !== 'sure') {
          sum[m.status === 'unsure' ? 'unsure' : 'notFound']++;
          if (before.told !== m.status) { before.told = m.status; addLog('•', it.title, m.status === 'unsure' ? 'no sure match in ' + appOf(it) + '’s search: choose it in the list' : 'not found in ' + appOf(it) + '’s search yet', it.kind); }
          continue;
        }
        const have = (it.kind === 'movie' ? ids.radarr.tmdb : ids.sonarr.tvdb).includes(m.pick.id);
        if (have) { sum.have++; remember(it, 'library'); continue; }
        if (sum.added >= c.maxPerRun) { sum.left++; continue; }
        let r; try { r = await add(it, m.pick); } catch (e) { r = { ok: false, message: e.message }; }
        if (r.ok && r.added) {
          sum.added++; remember(it, 'added');
          const name = r.title || m.pick.title, y = r.year || m.pick.year || '';
          d.logAdd({ ts: Date.now(), username: 'Netflix', role: 'automation', service: svcOf(it), type: it.kind, title: name, year: y, ip: 'netflix' });
          d.notify('added', (it.kind === 'movie' ? '🎬 ' : '📺 ') + name + (y ? ' (' + y + ')' : ''), 'Added to ' + appOf(it) + ' from Netflix’s release list. On Netflix ' + it.date + '.', 'good',
            { svc: svcOf(it), item: r.item || { id: r.id, title: name } });
          addLog('✓', name + (y ? ' (' + y + ')' : ''), 'added to ' + appOf(it) + ' · on Netflix ' + it.date, it.kind);
        } else if (r.ok) { sum.have++; remember(it, 'library'); } else { sum.failed++; addLog('⚠', it.title, r.message || 'could not be added', it.kind); }
      }
      s.lastRun = Date.now(); s.lastError = ''; s.lastSummary = sum;
      addLog('▶', '', sum.listed + ' titles on the list · ' + sum.added + ' added · ' + sum.have + ' already there or handled' + (sum.unsure ? ' · ' + sum.unsure + ' to choose' : '') +
        (sum.notFound ? ' · ' + sum.notFound + ' not found' : '') + (sum.failed ? ' · ' + sum.failed + ' failed' : '') + (sum.left ? ' · ' + sum.left + ' left for the next check' : ''));
      return sum;
    } catch (e) {
      s.lastError = e.message; addLog('⚠', '', e.message); d.logError('netflix', e.message, base);
      return { ok: false, message: e.message };
    } finally {
      const cut = Date.now() - KEEP_MS;
      for (const k of ['matches', 'done', 'skipped']) for (const id of Object.keys(s[k])) if ((s[k][id].at || 0) < cut) delete s[k][id];
      running = false; save();
    }
  }
  function tick () {
    const c = settings(), s = state();
    if (!c.enabled || running) return;
    const due = s.lastError ? (s.lastTry || 0) + Math.min(RETRY_MS, c.everyHours * 3600000) : (s.lastRun || 0) + c.everyHours * 3600000;
    if (Date.now() >= due) run(false).catch(() => {});
  }
  function start () {
    setTimeout(tick, 45000).unref();
    setInterval(tick, 5 * 60000).unref();
  }

  /* ---------- the list in Settings ---------- */
  async function titles (fresh) {
    const c = settings(), s = state();
    const items = (await calendar(fresh)).filter(it => wanted(it, c));
    matchAll(items, fresh).catch(() => {});
    const waiting = new Set(queue.map(x => x.id)), ids = {};
    for (const svc of new Set(items.filter(ready).map(svcOf))) ids[svc] = await d.libraryIds(svc);
    const have = (it, id) => { const l = ids[svcOf(it)]; return !!l && (it.kind === 'movie' ? l.tmdb : l.tvdb).includes(id); };
    let pending = 0;
    const out = items.map(it => {
      const m = cached(it), o = { id: it.id, title: it.title, kind: it.kind, cats: it.cats, date: it.date, exact: it.exact, url: it.url, skipped: !!s.skipped[it.id] };
      if (!ready(it)) return Object.assign(o, { status: 'noapp', message: appOf(it) + ' isn’t set up' });
      if (!m) {
        const f = failed.get(it.id);
        if (f && !waiting.has(it.id)) return Object.assign(o, { status: 'failed', message: f.message });
        pending++; return Object.assign(o, { status: 'pending' });
      }
      if (m.status === 'sure') return Object.assign(o, { status: have(it, m.pick.id) ? 'library' : 'sure', pick: m.pick, before: !!s.done[it.id] });
      const owned = m.candidates.find(x => s.done[it.id] && s.done[it.id].pick === x.id && have(it, x.id));
      return owned ? Object.assign(o, { status: 'library', pick: owned }) : Object.assign(o, { status: m.status, candidates: m.candidates.map(x => Object.assign({ have: have(it, x.id) }, x)) });
    });
    return { ok: true, items: out, pending };
  }
  const status = () => { const s = state(); return { ok: true, settings: settings(), countries: COUNTRIES, running, lastRun: s.lastRun || 0, lastError: s.lastError || '', lastSummary: s.lastSummary || null, log: s.log.slice(0, 60) }; };

  async function handle (req, res, u, me) {
    const sub = u.pathname.replace('/api/admin/netflix', ''), M = req.method;
    const body = async () => { try { const b = JSON.parse((await d.readBody(req)) || '{}'); return b && typeof b === 'object' ? b : {}; } catch (_) { return {}; } };
    const known = id => cal.items.find(x => x.id === String(id || ''));
    if (sub === '' && M === 'GET') return d.sendJSON(res, 200, status());
    if (sub === '/settings' && M === 'POST') { saveSettings(await body()); setTimeout(tick, 1500).unref(); return d.sendJSON(res, 200, status()); }
    if (sub === '/check' && M === 'POST') { const r = await run(true); return d.sendJSON(res, r.ok ? 200 : 502, Object.assign(status(), { ok: r.ok, message: r.message || '', summary: r })); }
    if (sub === '/titles' && M === 'GET') {
      try { return d.sendJSON(res, 200, await titles(u.searchParams.get('fresh') === '1')); }
      catch (e) { return d.sendJSON(res, 502, { ok: false, message: e.message }); }
    }
    if (sub === '/add' && M === 'POST') {
      const b = await body(), it = known(b.id);
      if (!it) return d.sendJSON(res, 404, { ok: false, message: 'That title isn’t on the list any more. Reload the list.' });
      const m = state().matches[it.id], pick = m && [m.pick].concat(m.candidates || []).find(x => x && x.id === String(b.pick || ''));
      if (!pick) return d.sendJSON(res, 400, { ok: false, message: 'Choose which title it is first' });
      const r = await add(it, pick, me, req);
      if (!r.ok) return d.sendJSON(res, 502, { ok: false, message: r.message || 'Could not be added' });
      state().done[it.id] = { at: Date.now(), how: r.added ? 'added' : 'library', pick: pick.id }; delete state().skipped[it.id];
      addLog('✓', (r.title || pick.title) + (pick.year ? ' (' + pick.year + ')' : ''), r.added ? 'added to ' + appOf(it) + ' by ' + me.username : 'already in ' + appOf(it), it.kind); save();
      return d.sendJSON(res, 200, { ok: true, added: !!r.added, message: r.message || '' });
    }
    if (sub === '/skip' && M === 'POST') {
      const b = await body(), it = known(b.id);
      if (!it) return d.sendJSON(res, 404, { ok: false, message: 'That title isn’t on the list any more. Reload the list.' });
      if (b.skip === false) delete state().skipped[it.id]; else state().skipped[it.id] = { at: Date.now(), title: it.title };
      save(); return d.sendJSON(res, 200, { ok: true });
    }
    if (sub === '/log' && M === 'DELETE') { state().log = []; save(); return d.sendJSON(res, 200, { ok: true }); }
    return false;
  }
  return { handle, start, run, titles, status, reload: () => { st = null; } };
}

module.exports = { createNetflixTitles, matchTitle, norm, DEFAULTS };
