'use strict';
/*
 * Indexers of Radarr, Sonarr and Lidarr (v2.36): see, add, change, turn on or off, test and remove them.
 *
 * Everything goes through the apps' own API (/indexer, /indexer/schema, /indexer/test, /indexer/action), so what an
 * indexer can be set to always follows the version of the app. Notes on that API:
 *  - Saving an indexer that's turned on makes the app test it first, and refuse it when the test fails. forceSave
 *    skips the test for an existing indexer; for a new one it only lets warnings through.
 *  - API keys and passwords come back as "********", and sending that back keeps the saved one. Older versions send
 *    them in the clear: they're masked here, so they never reach the browser.
 * Only fields the app itself lists are passed on. API: /api/admin/indexers (admins).
 */
const fs = require('fs');
const path = require('path');

const MASK = '********';
const APPS = { radarr: { label: 'Radarr', api: '/api/v3' }, sonarr: { label: 'Sonarr', api: '/api/v3' }, lidarr: { label: 'Lidarr', api: '/api/v1' } };
const SCHEMA_TTL = 10 * 60000;
const EDITABLE = new Set(['textbox', 'url', 'path', 'filePath', 'password', 'number', 'checkbox', 'select', 'tag', 'tagSelect']);

class Fail extends Error { constructor (status, message, extra) { super(message); this.status = status; this.extra = extra || {}; } }

const isSecret = f => /^(password|apiKey)$/i.test(String(f.privacy || '')) || f.type === 'password' || /(api_?key|passkey|password|cookie|token|secret|rsskey)$/i.test(String(f.name || ''));
// keys that end up in an error text, e.g. in the address that failed
const scrub = t => String(t == null ? '' : t).replace(/\b((?:api_?key|passkey|password|token|rsskey|r|pass|auth)=)[^&\s"'<>)\]]+/gi, '$1…').replace(/\s+/g, ' ').trim().slice(0, 400);
const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length);
const isOn = x => !!(x.enableRss || x.enableAutomaticSearch || x.enableInteractiveSearch);

// The value typed in the form → what the app expects for that field
function fieldValue (f, v) {
  if (Array.isArray(f.value) || f.type === 'tag' || f.type === 'tagSelect') {
    const list = (Array.isArray(v) ? v : String(v == null ? '' : v).split(',')).map(x => String(x).trim()).filter(Boolean).slice(0, 500);
    const text = (Array.isArray(f.value) && f.value.some(x => typeof x === 'string')) || (f.type !== 'select' && !(Array.isArray(f.value) && f.value.some(x => typeof x === 'number')));
    if (text) return list;
    const bad = list.find(x => !/^-?\d+$/.test(x)); if (bad) throw new Fail(400, (f.label || f.name) + ': “' + bad.slice(0, 40) + '” isn’t a number');
    return list.map(Number);
  }
  if (f.type === 'checkbox') return v === true || v === 'true';
  if (f.type === 'number') {
    if (v == null || String(v).trim() === '') return null;
    const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n)) throw new Fail(400, (f.label || f.name) + ' must be a number');
    return n;
  }
  if (f.type === 'select') return v == null || v === '' ? (f.value == null ? null : f.value) : /^-?\d+$/.test(String(v)) && typeof f.value !== 'string' ? Number(v) : String(v);
  return v == null ? '' : String(v).trim().slice(0, 4000);
}

function createArrIndexers (d) {
  const FILE = path.join(d.dataDir, 'indexers.json');
  // what was on before an indexer was turned off here, so turning it on again brings the same back
  let memory = {}; try { memory = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) {}
  const saveMemory = () => { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(memory)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { d.log('indexers: could not save (' + e.message + ')'); } };
  const memKey = (svc, x) => svc + '|' + x.id + '|' + x.implementation;
  const schemas = {};
  const conf = svc => { const c = d.readConfig()[svc] || {}; return c.url && c.apiKey ? { base: d.normUrl(c.url), key: c.apiKey } : null; };

  async function call (svc, method, sub, body, timeout) {
    const a = conf(svc), L = APPS[svc].label; if (!a) throw new Fail(400, L + ' isn’t set up in MEDIARR');
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    let up;
    try {
      up = await d.upstream(a.base + APPS[svc].api + sub, { method, body: payload, timeout: timeout || 20000,
        headers: Object.assign({ 'X-Api-Key': a.key, Accept: 'application/json' }, payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}) });
    } catch (e) { throw new Fail(502, 'Could not reach ' + L + ' (' + e.message + ')'); }
    let j = null; try { j = JSON.parse(up.body.toString('utf8') || 'null'); } catch (_) {}
    if (up.status >= 200 && up.status < 300) return j;
    if (up.status === 401) throw new Fail(502, L + ' refused MEDIARR’s API key. Check it in Settings');
    if (Array.isArray(j)) {                        // what the app found wrong with the indexer
      const problems = j.map(f => ({ field: String(f.propertyName || '').split('.').pop().replace(/^./, c => c.toLowerCase()), message: scrub(f.errorMessage), detail: scrub(f.detailedDescription), warning: !!f.isWarning || /^warning$/i.test(String(f.severity || '')) })).filter(p => p.message);
      if (problems.length) throw new Fail(422, problems.map(p => p.message).join(' · '), { problems });
    }
    if (up.status === 404) throw new Fail(404, sub.startsWith('/indexer/') && /\d$/.test(sub) ? 'That indexer isn’t in ' + L + ' any more' : L + ' didn’t recognise the request. Is its address in Settings right?');
    throw new Fail(502, L + ' answered HTTP ' + up.status + (j && j.message ? ': ' + scrub(j.message) : ''));
  }
  const list = async svc => { const l = await call(svc, 'GET', '/indexer'); if (!Array.isArray(l)) throw new Fail(502, APPS[svc].label + ' didn’t send a list of indexers. Is its address in Settings right?'); return l; };
  async function one (svc, id) {
    if (!/^\d+$/.test(String(id))) throw new Fail(400, 'Which indexer?');
    const x = await call(svc, 'GET', '/indexer/' + id);
    if (!x || !Array.isArray(x.fields)) throw new Fail(404, 'That indexer isn’t in ' + APPS[svc].label + ' any more');
    return x;
  }
  async function schema (svc) {
    const a = conf(svc), key = a ? a.base : '', hit = schemas[svc];
    if (hit && hit.key === key && Date.now() - hit.at < SCHEMA_TTL) return hit.list;
    const l = await call(svc, 'GET', '/indexer/schema', null, 45000);
    if (!Array.isArray(l)) throw new Fail(502, APPS[svc].label + ' didn’t send its kinds of indexers');
    schemas[svc] = { key, at: Date.now(), list: l };
    return l;
  }
  async function template (svc, b) {
    const t = (await schema(svc)).find(x => x.implementation === String(b.implementation || ''));
    if (!t) throw new Fail(400, 'Choose what kind of indexer it is');
    const p = b.preset ? (t.presets || []).find(x => x.name === String(b.preset)) : null;
    const x = JSON.parse(JSON.stringify(p || t)); delete x.presets; delete x.id;
    if (!p) x.name = '';
    return x;
  }

  /* ---------- what the browser gets ---------- */
  const fromProwlarr = x => /\(Prowlarr\)\s*$/i.test(String(x.name || ''));
  const slim = (x, failing) => ({
    id: x.id, name: String(x.name || ''), kind: String(x.implementationName || x.implementation || ''), protocol: String(x.protocol || '').toLowerCase().replace(/downloadprotocol$/, ''),
    on: isOn(x), rss: !!x.enableRss, auto: !!x.enableAutomaticSearch, manual: !!x.enableInteractiveSearch, hasRss: x.supportsRss !== false, hasSearch: x.supportsSearch !== false,
    priority: x.priority, prowlarr: fromProwlarr(x), failing: !!failing
  });
  function form (x) {
    return Object.assign(slim(x), {
      id: x.id || 0, implementation: x.implementation, infoLink: /^https?:\/\//i.test(String(x.infoLink || '')) ? x.infoLink : '', note: x.message && x.message.message ? scrub(x.message.message) : '',
      tags: Array.isArray(x.tags) ? x.tags : [], downloadClientId: x.downloadClientId || 0,
      fields: x.fields.filter(f => f.hidden !== 'hidden' && !(f.hidden === 'hiddenIfNotSet' && empty(f.value))).map(f => ({
        name: f.name, label: f.label || f.name, type: EDITABLE.has(f.type) ? f.type : 'other', secret: isSecret(f), advanced: !!f.advanced, unit: f.unit || '', placeholder: typeof f.placeholder === 'string' ? f.placeholder : '',
        help: scrub(f.helpText), warning: scrub(f.helpTextWarning), multi: Array.isArray(f.value), value: isSecret(f) && !empty(f.value) ? MASK : (f.value == null ? '' : f.value),
        options: Array.isArray(f.selectOptions) ? f.selectOptions.map(o => ({ value: o.value, name: String(o.name) })) : null, dynamic: !!f.selectOptionsProviderAction
      }))
    });
  }
  // the app's own record (or its template) with the changes from the form in it, and nothing else
  async function compose (svc, b) {
    const x = b.id ? await one(svc, b.id) : await template(svc, b);
    if (typeof b.name === 'string') x.name = b.name.trim().slice(0, 200);
    if (!x.name) throw new Fail(400, 'Give the indexer a name');
    const flags = { rss: 'enableRss', auto: 'enableAutomaticSearch', manual: 'enableInteractiveSearch' };
    for (const k of Object.keys(flags)) if (typeof b[k] === 'boolean') x[flags[k]] = b[k] && (k === 'rss' ? x.supportsRss !== false : x.supportsSearch !== false);
    if (b.priority != null && b.priority !== '') { const n = Number(b.priority); if (!Number.isInteger(n) || n < 1 || n > 50) throw new Fail(400, 'Priority must be a whole number from 1 to 50'); x.priority = n; }
    if (Array.isArray(b.tags)) x.tags = b.tags.map(Number).filter(n => Number.isInteger(n) && n > 0);
    if (b.downloadClientId != null) { const n = Number(b.downloadClientId); if (Number.isInteger(n) && n >= 0) x.downloadClientId = n; }
    const given = b.fields && typeof b.fields === 'object' ? b.fields : {};
    for (const f of x.fields) {
      if (!Object.prototype.hasOwnProperty.call(given, f.name) || !EDITABLE.has(f.type)) continue;
      if (isSecret(f) && given[f.name] === MASK) { if (!b.id) f.value = ''; continue; }      // unchanged: keep what's saved
      f.value = fieldValue(f, given[f.name]);
    }
    return x;
  }

  async function overview () {
    const apps = await Promise.all(Object.keys(APPS).map(async svc => {
      const o = { id: svc, label: APPS[svc].label, configured: !!conf(svc), error: '', indexers: [], health: [] };
      if (!o.configured) return o;
      try {
        const [l, h] = await Promise.all([list(svc), call(svc, 'GET', '/health').catch(() => [])]);
        const health = (Array.isArray(h) ? h : []).filter(x => /^Indexer/.test(String(x.source || '')));
        const down = health.filter(x => /StatusCheck$/.test(x.source)).map(x => String(x.message || '')).join(' | ');
        // the status message names the indexers the app has paused after failures: "…: name, name"
        const names = down.split(' | ').flatMap(m => m.slice(m.indexOf(':') + 1).split(',').map(n => n.trim().toLowerCase())).filter(Boolean);
        o.health = health.map(x => ({ bad: /^error$/i.test(String(x.type)), message: scrub(x.message) }));
        o.indexers = l.map(x => slim(x, names.includes(String(x.name || '').toLowerCase()) || /^All indexers/i.test(down) && isOn(x))).sort((a, b) => a.name.localeCompare(b.name));
      } catch (e) { o.error = e.message; }
      return o;
    }));
    return { ok: true, apps };
  }

  async function handle (req, res, u, me) {
    const M = req.method, parts = u.pathname.replace('/api/admin/indexers', '').split('/').filter(Boolean);
    const body = async () => { try { const b = JSON.parse((await d.readBody(req)) || '{}'); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; } catch (_) { return {}; } };
    const send = o => d.sendJSON(res, 200, Object.assign({ ok: true }, o));
    try {
      if (!parts.length) return M === 'GET' ? d.sendJSON(res, 200, await overview()) : false;
      const svc = parts[0], act = parts[1] || ''; if (!Object.prototype.hasOwnProperty.call(APPS, svc) || parts.length > 2) return false;
      const L = APPS[svc].label, q = u.searchParams;
      if (M === 'GET' && act === 'kinds') {
        return send({ kinds: (await schema(svc)).map(t => ({ implementation: t.implementation, name: String(t.implementationName || t.implementation), protocol: slim(t).protocol, presets: (t.presets || []).map(p => String(p.name)) })) });
      }
      if (M === 'GET' && act === 'form') {
        const x = q.get('id') ? await one(svc, q.get('id')) : await template(svc, { implementation: q.get('implementation'), preset: q.get('preset') });
        const [tags, clients] = await Promise.all([call(svc, 'GET', '/tag').catch(() => []), call(svc, 'GET', '/downloadclient').catch(() => [])]);
        const f = form(x);
        if (!q.get('id')) { f.rss = f.hasRss; f.auto = f.manual = f.hasSearch; f.on = true; if (q.get('preset')) f.name = q.get('preset'); }
        return send({ form: f, tagList: (Array.isArray(tags) ? tags : []).map(t => ({ id: t.id, label: String(t.label) })),
          clients: (Array.isArray(clients) ? clients : []).filter(c => slim(c).protocol === f.protocol).map(c => ({ id: c.id, name: String(c.name) })) });
      }
      if (M === 'POST' && act === 'save') {
        const b = await body(), x = await compose(svc, b), was = b.id ? '' : 'added';
        if (b.off === true && isOn(x)) { const m = { rss: x.enableRss, auto: x.enableAutomaticSearch, manual: x.enableInteractiveSearch }; x.enableRss = x.enableAutomaticSearch = x.enableInteractiveSearch = false; b.keep = m; }
        const r = await call(svc, b.id ? 'PUT' : 'POST', '/indexer' + (b.id ? '/' + b.id : '') + (b.force === true ? '?forceSave=true' : ''), x, 90000);
        const id = (r && r.id) || Number(b.id) || 0;
        if (b.keep && id) { memory[memKey(svc, { id, implementation: x.implementation })] = b.keep; saveMemory(); }
        d.log('indexers: ' + me.username + ' ' + (was || 'changed') + ' "' + x.name + '" in ' + L);
        return send({ id });
      }
      if (M === 'POST' && act === 'test') {
        const b = await body(), full = b.fields || !b.id, x = full ? await compose(svc, b) : await one(svc, b.id), t = Date.now();
        await call(svc, 'POST', '/indexer/test', x, 90000);
        return send({ ms: Date.now() - t });
      }
      if (M === 'POST' && act === 'options') {      // choices the app looks up itself, e.g. an indexer's categories
        const b = await body(); if (!b.name) b.name = 'New indexer';
        const x = await compose(svc, b), f = x.fields.find(k => k.name === b.field), a = f && f.selectOptionsProviderAction;
        if (!a || !/^[A-Za-z0-9_]+$/.test(a)) throw new Fail(400, 'That field has no choices to load');
        const r = await call(svc, 'POST', '/indexer/action/' + a, x, 60000);
        return send({ options: (r && Array.isArray(r.options) ? r.options : []).map(o => ({ value: o.value, name: String(o.name), parent: o.parentValue == null ? null : o.parentValue })) });
      }
      if (M === 'POST' && act === 'toggle') {
        const b = await body(), x = await one(svc, b.id), k = memKey(svc, x);
        if (b.on === true) {
          if (!isOn(x)) {
            const m = memory[k] || { rss: true, auto: true, manual: true }, rss = x.supportsRss !== false, search = x.supportsSearch !== false;
            x.enableRss = rss && !!m.rss; x.enableAutomaticSearch = search && !!m.auto; x.enableInteractiveSearch = search && !!m.manual;
            if (!isOn(x)) { x.enableRss = rss; x.enableAutomaticSearch = x.enableInteractiveSearch = search; }
          }
        } else {
          if (isOn(x)) memory[k] = { rss: !!x.enableRss, auto: !!x.enableAutomaticSearch, manual: !!x.enableInteractiveSearch };
          x.enableRss = x.enableAutomaticSearch = x.enableInteractiveSearch = false;
        }
        await call(svc, 'PUT', '/indexer/' + x.id + '?forceSave=true', x, 60000); saveMemory();
        d.log('indexers: ' + me.username + ' turned ' + (b.on === true ? 'on' : 'off') + ' "' + x.name + '" in ' + L);
        return send({ indexer: slim(x) });
      }
      if (M === 'DELETE' && /^\d+$/.test(act)) {
        const x = await one(svc, act);
        await call(svc, 'DELETE', '/indexer/' + act, null, 30000);
        delete memory[memKey(svc, x)]; saveMemory();
        d.log('indexers: ' + me.username + ' removed "' + x.name + '" from ' + L);
        return send({});
      }
      return false;
    } catch (e) {
      if (!(e instanceof Fail)) d.logError('indexers', e.message, u.pathname);
      return d.sendJSON(res, e instanceof Fail ? e.status : 500, Object.assign({ ok: false, message: e.message }, e.extra));
    }
  }
  return { handle };
}

module.exports = { createArrIndexers, fieldValue, scrub, isSecret };
