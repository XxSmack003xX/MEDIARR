/*
 * Speed test (v2.38): how fast this server's internet connection is, to test servers around the world.
 *
 * The servers are LibreSpeed's public ones (https://librespeed.org, open source, run by volunteers and hosting
 * companies for exactly this), plus the test files Vultr publishes for cities LibreSpeed doesn't cover (download
 * only). The current LibreSpeed list is fetched when a test starts; the copy below is used when that fails.
 * Protocol: GET dlURL?ckSize=N sends N MiB of random data, POST ulURL takes any body, GET ulURL answers empty.
 *
 * Measuring runs in a worker thread, so a fast connection can't hold up MEDIARR itself. Each test has a limit on
 * time and on data. Only one runs at a time. The test servers see this server's IP address, as with any website;
 * nothing else about it is sent.
 * API: /api/admin/speedtest (admins). History: speedtest.json in the data folder.
 */
'use strict';
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const dns = require('dns');
const crypto = require('crypto');

const LIST_URL = 'https://librespeed.org/backend-servers/servers.php';
// id, name, address, download path, upload (and ping) path, who runs it
const BUILT_IN = [
  [51, 'Amsterdam, Netherlands (Clouvider)', 'https://ams.speedtest.clouvider.net/backend', 'garbage.php', 'empty.php', 'Clouvider'],
  [94, 'Amsterdam, Netherlands (Sharktech)', 'https://amsspeed.sharktech.net', 'backend/garbage.php', 'backend/empty.php', 'Sharktech'],
  [104, 'Argalasti, Magnesia, Greece (Cosmote)', 'https://argalasti.skoultsos.eu/', 'backend/garbage.php', 'backend/empty.php', 'skoultsos.eu'],
  [53, 'Atlanta, United States (Clouvider)', 'https://atl.speedtest.clouvider.net/backend', 'garbage.php', 'empty.php', 'Clouvider'],
  [75, 'Bangalore, India (DigitalOcean)', 'https://in1.backend.librespeed.org/', 'garbage.php', 'empty.php', 'DigitalOcean'],
  [33, 'Bari, Italy (GARR)', 'https://st-be-ba1.infra.garr.it', 'garbage.php', 'empty.php', 'Consortium GARR'],
  [106, 'Belgrade, Serbia (SOX)', 'https://speedtest1.sox.rs/librespeed/', 'backend/garbage.php', 'backend/empty.php', 'Serbian Open eXchange'],
  [34, 'Bologna, Italy (GARR)', 'https://st-be-bo1.infra.garr.it', 'garbage.php', 'empty.php', 'Consortium GARR'],
  [98, 'Bucharest, Romania (ByteShield)', 'https://speedtest.byteshield.ro:6060/', 'backend/garbage.php', 'backend/empty.php', 'ByteShield Hosting SRL'],
  [93, 'Chicago, USA (Sharktech)', 'https://chispeed.sharktech.net', 'backend/garbage.php', 'backend/empty.php', 'Sharktech'],
  [92, 'Denver, USA (Sharktech)', 'https://denspeed.sharktech.net', 'backend/garbage.php', 'backend/empty.php', 'Sharktech'],
  [50, 'Frankfurt, Germany (Clouvider)', 'https://fra.speedtest.clouvider.net/backend', 'garbage.php', 'empty.php', 'Clouvider'],
  [86, 'Frankfurt, Germany (FRA01)', 'https://speedtest.lumischvps.cloud/', 'backend/garbage.php', 'backend/empty.php', 'LumischVPS'],
  [105, 'Frankfurt, Germany (FS IT-Systeme GmbH)', 'https://speed.fs-it.systems/', 'backend/garbage.php', 'backend/empty.php', 'FS IT-Systeme GmbH'],
  [77, 'Ghom, Iran (Amin IDC)', 'https://fastme.ir/', 'backend/garbage.php', 'backend/empty.php', 'Bardia Moshiri'],
  [100, 'Grand Rapids, Michigan (RackGenius)', 'https://mispeed.rackgenius.com/', 'backend/garbage.php', 'backend/empty.php', 'RackGenius'],
  [22, 'Helsinki, Finland (3) (Hetzner)', 'https://finew.openspeed.org/', 'backend437/garbage.php', 'backend437/empty.php', 'Daily Health Insurance Group'],
  [24, 'Helsinki, Finland (5) (Hetzner)', 'https://fast.kabi.tk/', 'garbage.php', 'empty.php', 'KABI.tk'],
  [101, 'Helsinki, Finland (Hetzner)', 'https://www.librespeed.fi/', 'backend/garbage.php', 'backend/empty.php', 'Pekka Jalonen'],
  [70, 'Johannesburg, South Africa (Host Africa)', 'https://za1.backend.librespeed.org/', 'garbage.php', 'empty.php', 'HOSTAFRICA'],
  [90, 'Las Vegas, USA (Sharktech)', 'https://lasspeed.sharktech.net', 'backend/garbage.php', 'backend/empty.php', 'Sharktech'],
  [49, 'London, England (Clouvider)', 'https://lon.speedtest.clouvider.net/backend', 'garbage.php', 'empty.php', 'Clouvider'],
  [91, 'Los Angeles, USA (Sharktech)', 'https://laxspeed.sharktech.net', 'backend/garbage.php', 'backend/empty.php', 'Sharktech'],
  [54, 'Los Angeles, United States (1) (Clouvider)', 'https://la.speedtest.clouvider.net/backend', 'garbage.php', 'empty.php', 'Clouvider'],
  [52, 'New York, United States (2) (Clouvider)', 'https://nyc.speedtest.clouvider.net/backend', 'garbage.php', 'empty.php', 'Clouvider'],
  [43, 'Nottingham, England (LayerIP)', 'https://uk1.backend.librespeed.org', 'garbage.php', 'empty.php', 'fosshost.org'],
  [103, 'Novi Sad, Vojvodina, Serbia (E-CAPS.net)', 'https://speed1.e-caps.net', 'backend/garbage.php', 'backend/empty.php', 'E-CAPS.net'],
  [28, 'Nuremberg, Germany (1) (Hetzner)', 'https://de1.backend.librespeed.org', 'garbage.php', 'empty.php', 'Snopyta'],
  [27, 'Nuremberg, Germany (2) (Hetzner)', 'https://de4.backend.librespeed.org', 'garbage.php', 'empty.php', 'LibreSpeed'],
  [30, 'Nuremberg, Germany (3) (Hetzner)', 'https://de3.backend.librespeed.org', 'garbage.php', 'empty.php', 'LibreSpeed'],
  [31, 'Nuremberg, Germany (4) (Hetzner)', 'https://de5.backend.librespeed.org', 'garbage.php', 'empty.php', 'LibreSpeed'],
  [46, 'Nuremberg, Germany (6) (Hetzner)', 'https://librespeed.lukas-heinrich.com/', 'garbage.php', 'empty.php', 'luki9100'],
  [95, 'Ohio, USA (Rust backend)', 'https://librespeed-rs.ir/', 'backend/garbage', 'backend/empty', 'Sudo Dios'],
  [74, 'Poznan, Poland (INEA)', 'https://speedtest.kamilszczepanski.com', 'garbage.php', 'empty.php', 'Kamil Szczepański'],
  [79, 'Prague, Czech Republic (CESNET)', 'https://speedtest.cesnet.cz', 'backend/garbage.php', 'backend/empty.php', 'CESNET'],
  [85, 'Prague, Czech Republic (Turris)', 'https://librespeed.turris.cz', 'backend/garbage.php', 'backend/empty.php', 'Turris'],
  [35, 'Roma, Italy (GARR)', 'https://st-be-rm2.infra.garr.it', 'garbage.php', 'empty.php', 'Consortium GARR'],
  [87, 'Serbia (SOX)', 'https://speedtest2.sox.rs', 'libre/backend/garbage.php', 'libre/backend/empty.php', 'Serbian Open eXchange (SOX)'],
  [68, 'Singapore (Salvatore Cahyo)', 'https://speedtest.dsgroupmedia.com', 'backend/garbage.php', 'backend/empty.php', 'Salvatore Cahyo'],
  [76, 'Tehran, Iran (Fanava)', 'https://speedme.ir/', 'backend/garbage.php', 'backend/empty.php', 'Bardia Moshiri'],
  [80, 'Tehran, Iran (Faraso)', 'https://st.bardia.tech', 'backend/garbage.php', 'backend/empty.php', 'Bardia Moshiri'],
  [82, 'Tokyo, Japan (A573)', 'https://librespeed.a573.net/', 'backend/garbage.php', 'backend/empty.php', 'A573'],
  [69, 'Vilnius, Lithuania (RackRay)', 'https://lt1.backend.librespeed.org/', 'garbage.php', 'empty.php', 'Time4VPS'],
  [78, 'Virginia, United States, OVH', 'https://speed.riverside.rocks/', 'garbage.php', 'empty.php', 'Riverside Rocks'],
  [102, 'Volzhsky, Russia (PowerNet)', 'https://speedtest.powernet.com.ru/', 'backend/garbage.php', 'backend/empty.php', 'PowerNet']
];
const VULTR = [['syd-au', 'Sydney, Australia'], ['sao-br', 'São Paulo, Brazil'], ['scl-cl', 'Santiago, Chile']];
const REGIONS = [
  ['North America', /\b(usa|united states|canada|mexico|ohio|michigan|virginia|texas|california|florida|new york|los angeles|chicago|toronto|montreal|atlanta|denver|las vegas|dallas|seattle|miami)\b/i],
  ['South America', /\b(brazil|chile|argentina|colombia|peru|uruguay|ecuador|venezuela|bolivia|paraguay)\b/i],
  ['Oceania', /\b(australia|new zealand|sydney|melbourne|perth|auckland|fiji)\b/i],
  ['Africa', /\b(south africa|kenya|nigeria|egypt|morocco|algeria|tunisia|ghana|johannesburg|cape town|senegal|angola|mauritius)\b/i],
  ['Middle East', /\b(iran|israel|united arab emirates|uae|dubai|saudi arabia|qatar|bahrain|kuwait|oman|jordan|iraq|lebanon|t(ü|u)rk(iye|ey))\b/i],
  ['Asia', /\b(india|japan|singapore|china|hong kong|taiwan|korea|thailand|vietnam|indonesia|malaysia|philippines|pakistan|bangladesh|kazakhstan|nepal|sri lanka|tokyo|cambodia)\b/i],
  ['Europe', /\b(netherlands|greece|italy|serbia|romania|germany|finland|england|united kingdom|uk|scotland|ireland|poland|czech|czechia|lithuania|latvia|estonia|russia|france|spain|portugal|belgium|switzerland|austria|sweden|norway|denmark|iceland|hungary|bulgaria|croatia|slovenia|slovakia|ukraine|moldova|albania|bosnia|luxembourg|malta|cyprus)\b/i]
];
const regionOf = name => (REGIONS.find(r => r[1].test(name)) || ['Other'])[0];
const LIMITS = { quick: { seconds: 10, bytes: 1500e6 }, one: { seconds: 10, bytes: 1500e6 }, world: { seconds: 6, bytes: 400e6 } };
const EVERY = { off: 0, '6h': 6 * 3600000, daily: 864e5, weekly: 7 * 864e5 };

function isPrivate (ip) {
  ip = String(ip || '').replace(/^::ffff:/i, '');
  if (net.isIPv4(ip)) return /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^(22[4-9]|2[3-5]\d)\./.test(ip);
  return !ip || /^(::1?$|f[cd]|fe[89ab]|ff)/i.test(ip);
}
/* the list comes from outside: only take what looks like a public test server */
function cleanServer (s, local) {
  if (!s || typeof s !== 'object') return null;
  const name = String(s.name || '').replace(/[\s\u0000-\u001f]+/g, ' ').trim().slice(0, 100);
  let base = String(s.server || '').trim(); if (base.startsWith('//')) base = 'https:' + base;
  let u; try { u = new URL(base); } catch (_) { return null; }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!name || !/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  if (!local && (net.isIP(host) ? isPrivate(host) : !host.includes('.') || /\.(local|lan|internal|home|localhost|arpa)$/i.test(host))) return null;
  const join = p => { p = String(p || ''); if (!p || /^[a-z]+:|^\/\/|\.\./i.test(p) || p.length > 200) return ''; return u.origin + (u.pathname.replace(/\/+$/, '') + '/' + p.replace(/^\/+/, '')); };
  const dl = join(s.dlURL), ul = join(s.ulURL), ping = join(s.pingURL || s.ulURL);
  if (!dl || !ping || !/^\d{1,9}$/.test(String(s.id))) return null;
  return { id: 'ls' + s.id, name, by: String(s.sponsorName || '').replace(/[\s\u0000-\u001f]+/g, ' ').trim().slice(0, 80), region: regionOf(name), dl: dl + '?ckSize=100', ul, ping };
}
const builtIn = () => BUILT_IN.map(r => cleanServer({ id: r[0], name: r[1], server: r[2], dlURL: r[3], ulURL: r[4], pingURL: r[4], sponsorName: r[5] })).filter(Boolean);
const vultr = () => VULTR.map(([k, name]) => { const h = 'https://' + k + '-ping.vultr.com/'; return { id: 'vu-' + k, name, by: 'Vultr', region: regionOf(name), dl: h + 'vultr.com.100MB.bin', ul: '', ping: h }; });

/* ================= the measuring, in a worker ================= */
function measure () {
  const w = workerData, say = m => parentPort.postMessage(m), UA = 'MEDIARR/1.0 (speed test)';
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const nameOf = e => {
    const c = String((e && e.code) || ''), m = String((e && e.message) || 'failed');
    if (c === 'PRIVATE') return 'its name leads to a private address here (a DNS filter such as Pi-hole may block it)';
    if (/ENOTFOUND|EAI_AGAIN/.test(c)) return 'its name could not be looked up';
    if (/ECONNREFUSED/.test(c)) return 'it refused the connection';
    if (/CERT|SELF_SIGNED|UNABLE_TO/.test(c)) return 'its certificate isn’t valid';
    if (/TIMEDOUT|TIMEOUT/.test(c)) return 'it didn’t answer in time';
    if (/ECONNRESET|EPIPE|socket hang up/.test(c + m)) return 'it closed the connection';
    return m.slice(0, 120);
  };
  const err = (code, message) => Object.assign(new Error(message || code), { code });
  // a test server must be on the internet, whatever its name leads to
  const lookup = (host, o, cb) => {
    if (typeof o === 'function') { cb = o; o = {}; }
    dns.lookup(host, Object.assign({}, o, { all: true }), (e, list) => {
      if (e) return cb(e);
      const ok = w.local ? list : list.filter(a => !isPrivate(a.address));
      if (!ok.length) return cb(err('PRIVATE'));
      if (o.all) cb(null, ok); else cb(null, ok[0].address, ok[0].family);
    });
  };
  const agents = () => ({ 'http:': new http.Agent({ keepAlive: true, maxSockets: 32 }), 'https:': new https.Agent({ keepAlive: true, maxSockets: 32 }) });
  const done = a => { a['http:'].destroy(); a['https:'].destroy(); };
  // send a request; resolves with the response (redirects followed for GET). onReq gets the request, to stop it.
  function ask (url, o) {
    return new Promise((resolve, reject) => {
      const go = (u, hops) => {
        if (!w.local && net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && isPrivate(u.hostname.replace(/^\[|\]$/g, ''))) return reject(err('PRIVATE'));
        let t0 = 0;
        const rq = (u.protocol === 'https:' ? https : http).request(u, { method: o.method || 'GET', agent: o.agents[u.protocol], lookup, headers: Object.assign({ 'User-Agent': UA, 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache' }, o.headers) }, res => {
          const ms = Number(process.hrtime.bigint() - (t0 || process.hrtime.bigint())) / 1e6;
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && !o.body && hops < 4) {
            res.resume(); let n; try { n = new URL(res.headers.location, u); } catch (_) { return reject(err('BAD', 'it sent a wrong redirect')); }
            if (!/^https?:$/.test(n.protocol)) return reject(err('BAD', 'it sent a wrong redirect'));
            return go(n, hops + 1);
          }
          res.on('error', () => {});
          resolve({ res, ms, url: u.href, rq });
        });
        // the time counts from when the connection is there, not from when it's asked for
        rq.on('socket', s => { const now = () => { t0 = process.hrtime.bigint(); }; if (s.connecting) s.once(u.protocol === 'https:' ? 'secureConnect' : 'connect', now); else now(); });
        rq.on('error', reject);
        rq.setTimeout(o.timeout || 10000, () => rq.destroy(err('TIMEOUT')));
        if (o.onReq) o.onReq(rq);
        if (o.body) o.body(rq); else rq.end();
      };
      try { go(new URL(url), 0); } catch (e) { reject(e); }
    });
  }
  const drain = res => new Promise((r, j) => { let n = 0; res.on('data', b => { n += b.length; if (n > 2e6) res.destroy(); }); res.on('end', () => r(n)); res.on('close', () => r(n)); res.on('error', j); });
  async function ping (s, count, timeout) {
    const a = agents(), out = [];
    try {
      for (let i = 0; i < count; i++) {
        const r = await ask(s.ping + (s.ping.includes('?') ? '&' : '?') + 'r=' + crypto.randomBytes(6).toString('hex'), { agents: a, timeout, method: s.ul ? 'GET' : 'HEAD' });
        await drain(r.res);
        if (r.res.statusCode !== 200) throw err('HTTP', 'it answered HTTP ' + r.res.statusCode);
        out.push(r.ms);
      }
    } finally { done(a); }
    const use = out.length > 2 ? out.slice(1) : out, sorted = use.slice().sort((x, y) => x - y);
    let j = 0; for (let i = 1; i < use.length; i++) j += Math.abs(use[i] - use[i - 1]);
    return { ms: sorted[Math.floor((sorted.length - 1) / 2)], min: sorted[0], jitter: use.length > 1 ? j / (use.length - 1) : 0 };
  }

  /* speed: several connections at once, for a fixed time (or until the data limit). The first moments, while the
     connections get up to speed, don't count. */
  const blob = crypto.randomBytes(1 << 20);
  async function transfer (s, dir, lim, onLive) {
    const a = agents(), live = new Set(), t0 = Date.now(), marks = [{ t: 0, b: 0 }], N = dir === 'down' ? 6 : 4;
    let bytes = 0, stop = false, last = null, good = 0, most = 20 * (1 << 20), finish, fails = 0;
    const over = new Promise(r => { finish = () => { if (stop) return; stop = true; marks.push({ t: Date.now() - t0, b: bytes }); for (const q of live) q.destroy(); r(); }; });
    const count = n => { if (stop) return; bytes += n; if (bytes >= lim.bytes) finish(); };
    const hold = q => { live.add(q); q.once('close', () => live.delete(q)); if (stop) q.destroy(); };
    const down = async () => {
      const r = await ask(s.dl + (s.dl.includes('?') ? '&' : '?') + 'r=' + crypto.randomBytes(6).toString('hex'), { agents: a, onReq: hold });
      if (r.res.statusCode !== 200) { r.res.resume(); throw err('HTTP', 'it answered HTTP ' + r.res.statusCode); }
      await new Promise((ok, no) => { let n = 0; r.res.on('data', b => { n += b.length; if (n > 16384) good = 1; count(b.length); }); r.res.on('end', () => n ? ok() : no(err('EMPTY', 'it sent no data'))); r.res.on('close', () => n ? ok() : no(err('EMPTY', 'it sent no data'))); r.res.on('error', no); });
    };
    let ulUrl = s.ul;
    /* An upload is sent in pieces that take about half a second each. If more were sent at once, a slow line's buffers
       would take it all straight away and there'd be nothing left to measure; if less, a fast or distant server would
       mostly be waited for. Each lane finds its own size from how long the server took to confirm the last piece. */
    const up = async lane => {
      const total = Math.min(lane.size, most), t1 = Date.now();
      const r = await ask(ulUrl, { agents: a, onReq: hold, method: 'POST', timeout: 20000, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': total }, body: rq => {
        let left = total;
        const more = () => {
          while (left > 0 && !rq.destroyed && !stop) {
            const n = Math.min(left, 65536), at = (total - left) % blob.length; left -= n;
            const ok = rq.write(blob.subarray(at, at + n), e => { if (!e) { count(n); } });
            if (!ok) { rq.once('drain', more); return; }
          }
          if (left <= 0) rq.end();
        };
        more();
      } });
      r.res.resume();
      if (r.res.statusCode === 413 && total > 65536) { most = Math.min(most, total >> 1); r.rq.destroy(); throw err('SMALLER'); }
      if (r.res.statusCode < 200 || r.res.statusCode > 299) { r.rq.destroy(); throw err('HTTP', 'it answered HTTP ' + r.res.statusCode); }
      good = 1;
      const took = Date.now() - t1;
      lane.size = took < 200 ? total * 4 : took < 450 ? total * 2 : took > 1300 ? Math.max(32768, total >> 1) : total;
    };
    const lane = async () => {
      const own = { size: 131072 }; let bad = 0;
      while (!stop) {
        try { await (dir === 'down' ? down() : up(own)); bad = 0; } catch (e) {
          if (stop) return;
          if (e.code === 'SMALLER') continue;
          last = e; if (++bad >= 3) { if (++fails >= N) finish(); return; }
          await wait(300);
        }
      }
    };
    try {
      if (dir === 'up') { const r = await ask(s.ul, { agents: a }); await drain(r.res); ulUrl = r.url; }   // where it really is, if it moved
      const timer = setInterval(() => {
        const t = Date.now() - t0; if (stop) return;
        marks.push({ t, b: bytes });
        const from = marks[Math.max(0, marks.length - 6)];
        onLive((bytes - from.b) * 8 / Math.max(1, t - from.t) / 1000, Math.min(1, Math.max(t / (lim.seconds * 1000), bytes / lim.bytes)));
        if (t >= lim.seconds * 1000) finish();
      }, 200);
      const lanes = Array.from({ length: N }, lane);
      await over; clearInterval(timer); lanes.forEach(l => l.catch(() => {}));
    } finally { done(a); }
    const end = marks[marks.length - 1], warm = marks.find(m => m.t >= Math.min(2000, end.t * 0.3)) || marks[0];
    // an upload that never finished a request still counts when it was sending for a good while
    if (!good && !(dir === 'up' && !last && end.b > 0 && end.t > 3000)) throw Object.assign(last || err('EMPTY', dir === 'down' ? 'it sent no data' : 'it took no data'), { bytes: end.b });
    // The system takes data for sending in bursts, so two moments don't compare well: fit a line through all of them.
    const use = marks.filter(m => m.t >= warm.t);
    let perMs = (end.b - warm.b) / Math.max(1, end.t - warm.t);
    if (use.length >= 5) {
      const mt = use.reduce((x, m) => x + m.t, 0) / use.length, mb = use.reduce((x, m) => x + m.b, 0) / use.length;
      const fit = use.reduce((x, m) => x + (m.t - mt) * (m.b - mb), 0) / use.reduce((x, m) => x + (m.t - mt) ** 2, 0);
      if (fit > 0) perMs = fit;
    }
    return { mbps: perMs * 8 / 1000, bytes: end.b };
  }
  async function test (s, lim, n, of) {
    const r = { server: { id: s.id, name: s.name, by: s.by, region: s.region }, at: Date.now(), ping: null, jitter: null, down: null, up: null, bytes: 0, error: '' };
    const live = (phase, mbps, part) => say({ type: 'live', phase, mbps, server: r.server, n, of, part, sofar: { ping: r.ping, jitter: r.jitter, down: r.down, up: r.up } });
    live('ping', 0, 0);
    try { const p = await ping(s, 8, 5000); r.ping = p.ms; r.jitter = p.jitter; } catch (e) { r.error = nameOf(e); return r; }
    live('down', 0, 0);
    try { const d = await transfer(s, 'down', lim, (m, p) => live('down', m, p)); r.down = d.mbps; r.bytes += d.bytes; } catch (e) { r.bytes += e.bytes || 0; r.error = 'Download: ' + nameOf(e); }
    if (s.ul && r.down != null) {
      live('up', 0, 0);
      try { const u = await transfer(s, 'up', lim, (m, p) => live('up', m, p)); r.up = u.mbps; r.bytes += u.bytes; } catch (e) { r.bytes += e.bytes || 0; r.error = 'Upload: ' + nameOf(e); }
    }
    return r;
  }
  async function survey (list) {
    const pings = {}, q = list.slice(); let n = 0;
    await Promise.all(Array.from({ length: 12 }, async () => { while (q.length) { const s = q.shift(); try { pings[s.id] = Math.round((await ping(s, 3, 4000)).min * 10) / 10; } catch (_) { pings[s.id] = -1; } say({ type: 'survey', part: ++n / list.length }); } }));
    say({ type: 'pings', pings });
    return list.filter(s => pings[s.id] >= 0).sort((x, y) => pings[x.id] - pings[y.id]).map(s => Object.assign({ near: pings[s.id] }, s));
  }
  (async () => {
    const lim = w.limits;
    if (w.kind === 'one') return say({ type: 'result', result: await test(w.servers[0], lim, 1, 1) });
    let near = await survey(w.servers);
    if (!near.length) throw new Error('None of the test servers could be reached. Is this server connected to the internet?');
    if (w.kind === 'ping') return;
    if (w.kind === 'quick') {
      near = near.filter(s => s.ul);
      // stay with last time's server while it's about as close as the closest, so results can be compared
      const p = near.find(s => s.id === w.prefer); if (p && p.near <= near[0].near * 1.25 + 5) near = [p].concat(near.filter(s => s !== p));
      let r = null;
      for (const s of near.slice(0, 3)) { r = await test(s, lim, 1, 1); if (r.down != null && r.up != null) break; }
      if (!r) throw new Error('No test server that takes uploads could be reached');
      return say({ type: 'result', result: r });
    }
    const regions = [...new Set(near.map(s => s.region))].filter(r => r !== 'Other'), pick = regions.map(r => near.filter(s => s.region === r));
    for (let i = 0; i < pick.length; i++) {
      let r = null;                                           // the closest in each part of the world, or the next one
      for (const s of pick[i].slice(0, 2)) { r = await test(s, lim, i + 1, pick.length); if (r.down != null) break; }
      say({ type: 'result', result: r });
    }
  })().then(() => { say({ type: 'done' }); parentPort.close(); }, e => { say({ type: 'done', error: e.message }); parentPort.close(); });
}

/* ================= in MEDIARR ================= */
function createSpeedTest (d) {
  const FILE = path.join(d.dataDir, 'speedtest.json'), local = process.env.MEDIARR_SPEEDTEST_LOCAL === '1', listUrl = process.env.MEDIARR_SPEEDTEST_LIST || LIST_URL;
  let st = null, run = null, listed = { at: 0, servers: null };
  function state () {
    if (st) return st;
    try { st = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { st = {}; }
    if (!Array.isArray(st.history)) st.history = [];
    if (!st.pings || typeof st.pings !== 'object') st.pings = {};
    return st;
  }
  const save = () => { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(state())); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { d.log('speed test: could not save (' + e.message + ')'); } };
  const schedule = () => { const s = (d.readConfig().speedtest || {}).schedule; return Object.prototype.hasOwnProperty.call(EVERY, s) ? s : 'off'; };

  async function servers (refresh) {
    if (listed.servers && (!refresh || Date.now() - listed.at < 864e5)) return listed.servers;
    let l = [];
    if (refresh) {
      try {
        const up = await d.upstream(listUrl, { headers: { Accept: 'application/json', 'User-Agent': 'MEDIARR/1.0' }, timeout: 8000 });
        const j = up.status === 200 && up.body.length < 2e6 ? JSON.parse(up.body.toString('utf8')) : null;
        const seen = new Set(); l = (Array.isArray(j) ? j : []).slice(0, 300).map(s => cleanServer(s, local)).filter(s => s && !seen.has(s.id) && seen.add(s.id));
      } catch (_) { l = []; }
    }
    const fresh = l.length >= (local ? 1 : 5);
    if (!fresh && listed.servers) return listed.servers;
    const all = (fresh ? l : builtIn()).concat(local ? [] : vultr());
    // the copy that's built in is only a stand-in: ask for the current list again next time
    listed = { at: fresh ? Date.now() : 0, servers: all };
    return all;
  }

  const round = (v, n) => v == null ? null : Math.round(v * 10 ** n) / 10 ** n;
  const tidy = r => Object.assign(r, { ping: round(r.ping, 1), jitter: round(r.jitter, 1), down: round(r.down, 2), up: round(r.up, 2) });
  async function start (kind, id, who) {
    if (run) { const e = new Error('A test is already running'); e.status = 409; throw e; }
    const me = run = { kind, who: who || '', at: Date.now(), phase: 'servers', part: 0, mbps: 0, server: null, n: 0, of: 0, sofar: null, results: [], error: '' };
    let list;
    try {
      list = await servers(true);
      if (kind === 'one') { list = list.filter(s => s.id === id); if (!list.length) { const e = new Error('That test server isn’t on the list any more'); e.status = 404; throw e; } }
      if (run !== me) return;                                  // stopped meanwhile
    } catch (e) { if (run === me) run = null; throw e; }
    const s = state(), prefer = (s.history.find(h => h.kind === 'quick' && h.results[0] && h.results[0].down != null) || { results: [{ server: {} }] }).results[0].server.id;
    let wk;
    try { wk = new Worker(__filename, { workerData: { speedtest: true, kind, servers: list, limits: LIMITS[kind] || LIMITS.quick, prefer, local } }); } catch (e) { run = null; throw e; }
    me.wk = wk; me.phase = kind === 'one' ? 'ping' : 'survey';
    const limit = setTimeout(() => end('The test took too long and was stopped'), 6 * 60000); limit.unref();
    function end (error) {
      if (run !== me) return;
      run = null; clearTimeout(limit); wk.terminate().catch(() => {});
      const good = me.results.some(r => r.down != null);
      if (!error && kind !== 'ping' && !good) error = me.results[0] ? me.results[0].server.name + ' couldn’t be tested: ' + me.results[0].error : 'Nothing could be tested';
      s.last = { at: Date.now(), kind, error: error || '' };
      if (me.results.length && (good || !error || kind !== 'ping')) {
        if (good) { s.history.unshift({ id: Date.now().toString(36), at: me.at, kind, who: me.who, results: me.results.map(tidy) }); if (s.history.length > 500) s.history.length = 500; }
      }
      if (error) d.logError('speedtest', error, kind);
      save();
    }
    me.end = end;
    wk.on('message', m => {
      if (run !== me) return;
      if (m.type === 'survey') { me.phase = 'survey'; me.part = m.part; }
      else if (m.type === 'pings') { Object.assign(s.pings, m.pings); s.pingsAt = Date.now(); }
      else if (m.type === 'live') Object.assign(me, { phase: m.phase, mbps: m.mbps, part: m.part, server: m.server, n: m.n, of: m.of, sofar: m.sofar });
      else if (m.type === 'result') { me.results.push(m.result); if (m.result.ping != null) s.pings[m.result.server.id] = round(m.result.ping, 1); }
      else if (m.type === 'done') end(m.error);
    });
    wk.on('error', e => end(e.message)); wk.on('exit', () => end('The test stopped unexpectedly'));
  }
  function stop () { if (!run) return false; const r = run; if (r.end) { r.results = r.results.filter(x => x.down != null); if (r.results.length) r.end(); else { run = null; r.wk.terminate().catch(() => {}); state().last = { at: Date.now(), kind: r.kind, error: '' }; } } else run = null; return true; }

  function status () {
    const s = state();
    return { ok: true, schedule: schedule(), last: s.last || null, history: s.history.slice(0, 200),
      running: run ? { kind: run.kind, who: run.who, at: run.at, phase: run.phase, part: run.part, mbps: round(run.mbps, 2), server: run.server, n: run.n, of: run.of, sofar: run.sofar && tidy(Object.assign({}, run.sofar)), results: run.results.map(r => tidy(Object.assign({}, r))) } : null };
  }
  async function tick () {
    const every = EVERY[schedule()]; if (!every || run) return;
    const s = state(), last = Math.max(s.autoAt || 0, (s.history.find(h => h.kind === 'quick') || {}).at || 0);
    if (Date.now() - last < every || Date.now() - (s.autoTry || 0) < 1800000) return;
    if (d.watching()) return;                                  // not while someone is playing or downloading
    s.autoTry = Date.now(); save();
    try { await start('quick', '', 'automatic'); s.autoAt = Date.now(); } catch (_) {}
  }
  const begin = () => { setTimeout(tick, 90000).unref(); setInterval(tick, Number(process.env.MEDIARR_SPEEDTEST_TICK_MS) || 5 * 60000).unref(); };

  async function handle (req, res, u, me) {
    const sub = u.pathname.replace('/api/admin/speedtest', ''), M = req.method;
    const body = async () => { try { const b = JSON.parse((await d.readBody(req)) || '{}'); return b && typeof b === 'object' ? b : {}; } catch (_) { return {}; } };
    try {
      if (sub === '' && M === 'GET') return d.sendJSON(res, 200, status());
      if (sub === '/servers' && M === 'GET') { const s = state(), l = await servers(false); return d.sendJSON(res, 200, { ok: true, pingsAt: s.pingsAt || 0, servers: l.map(x => ({ id: x.id, name: x.name, by: x.by, region: x.region, upload: !!x.ul, ping: s.pings[x.id] == null ? null : s.pings[x.id] })) }); }
      if (sub === '/run' && M === 'POST') {
        const b = await body(); if (!['quick', 'world', 'one', 'ping'].includes(b.kind)) return d.sendJSON(res, 400, { message: 'Which test?' });
        await start(b.kind, String(b.server || ''), me.username); return d.sendJSON(res, 202, status());
      }
      if (sub === '/stop' && M === 'POST') { stop(); return d.sendJSON(res, 200, status()); }
      if (sub === '/settings' && M === 'POST') {
        const b = await body(); if (!Object.prototype.hasOwnProperty.call(EVERY, b.schedule)) return d.sendJSON(res, 400, { message: 'Choose how often' });
        const c = d.readConfig(); c.speedtest = Object.assign({}, c.speedtest, { schedule: b.schedule }); d.writeConfig(c); return d.sendJSON(res, 200, status());
      }
      if (sub === '/history' && M === 'DELETE') { state().history = []; delete state().last; save(); return d.sendJSON(res, 200, status()); }
      return false;
    } catch (e) { return d.sendJSON(res, e.status || 500, { message: e.message }); }
  }
  return { handle, start: begin, stop };
}

if (!isMainThread && workerData && workerData.speedtest) measure();
module.exports = { createSpeedTest, cleanServer, regionOf, builtIn, vultr, isPrivate };
