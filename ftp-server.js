'use strict';
/*
 * FTP server with TLS (v2.35): the folder behind the Downloads button, for FTP programs such as FileZilla.
 *
 * - "Explicit FTP over TLS" (FTPS, RFC 4217) and nothing else: a login is refused until the connection is encrypted,
 *   and so is a transfer whose data connection isn't. TLS 1.2 or newer.
 * - Read-only. It serves what the Downloads settings point at, a local folder or a WebDAV server, and nothing above it.
 * - MEDIARR's own accounts and passwords, with the same lockout after wrong passwords. Downloads are logged and count
 *   towards the daily limit like those from the Downloads button.
 * - Passive mode only: the server never connects out to an address a client names.
 * - Off until it's turned on. It makes its own certificate the first time (kept in ftp-cert.json), or uses yours.
 * No packages are needed: Node's net, tls and crypto do it all. API: /api/admin/ftp (admins).
 */
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const dns = require('dns');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = { enabled: false, port: 2121, pasvMin: 2122, pasvMax: 2141, pasvHost: '', access: 'all', files: 'videos', certFile: '', keyFile: '' };
const MAX_SESSIONS = 100, MAX_PER_IP = 20, MAX_LINE = 4096, MAX_QUEUE = 64;
const LOGIN_MS = 60000, IDLE_MS = 15 * 60000, DATA_WAIT_MS = 30000, STALL_MS = 120000;
const COUNT_ONCE_MS = 12 * 3600000;       // resuming or fetching a file in parts counts once
const LIST_TTL = 20000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------- a self-signed certificate, written out by hand (Node can't make one) ---------- */
function der (tag, ...parts) {
  const body = Buffer.concat(parts.map(p => Buffer.isBuffer(p) ? p : Buffer.from(p)));
  const n = body.length, len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag].concat(len)), body]);
}
function oid (s) {
  const a = s.split('.').map(Number), out = [a[0] * 40 + a[1]];
  for (const v of a.slice(2)) { const b = [v & 127]; for (let x = Math.floor(v / 128); x > 0; x = Math.floor(x / 128)) b.unshift((x & 127) | 128); out.push(...b); }
  return der(6, out);
}
const seq = (...p) => der(0x30, ...p);
function derTime (t) {
  const s = new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z';
  return Number(s.slice(0, 4)) < 2050 ? der(0x17, s.slice(2)) : der(0x18, s);
}
function makeCertificate (names) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const alg = seq(oid('1.2.840.10045.4.3.2'));                                  // ecdsa-with-SHA256
  const name = seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, 'MEDIARR FTP'))));
  const serial = crypto.randomBytes(16); serial[0] = (serial[0] & 0x7f) | 0x01;
  const san = seq(...names.map(n => net.isIPv4(n) ? der(0x87, n.split('.').map(Number)) : der(0x82, n)));
  const ext = (id, value, critical) => seq(oid(id), ...(critical ? [der(1, [0xff])] : []), der(4, value));
  const tbs = seq(der(0xa0, der(2, [2])), der(2, serial), alg, name,
    seq(derTime(Date.now() - 864e5), derTime(Date.now() + 3650 * 864e5)), name, publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(ext('2.5.29.19', seq(), true), ext('2.5.29.15', der(3, [7, 0x80]), true), ext('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.1'))), ext('2.5.29.17', san))));
  const cert = seq(tbs, alg, der(3, [0], crypto.sign('sha256', tbs, privateKey)));
  return { cert: '-----BEGIN CERTIFICATE-----\n' + cert.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n', key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

const plainIp = ip => String(ip || '').replace(/^::ffff:/i, '');
// an FTP path → folder names below the root, or null when it isn't acceptable. ".." stops at the root.
function segments (cwd, arg) {
  const out = String(arg || '').startsWith('/') ? [] : cwd.slice();
  for (const s of String(arg || '').split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') { out.pop(); continue; }
    if (s.startsWith('.') || /[\0\r\n]/.test(s) || s.includes('\\')) return null;
    if (process.platform === 'win32' && /[:*?"<>|]|[. ]$/.test(s)) return null;
    out.push(s);
  }
  return out;
}
const stamp = t => new Date(t || 0).toISOString().replace(/[-:T]/g, '').slice(0, 14);
function listLine (e) {
  const d = new Date(e.mtime || 0), old = Math.abs(Date.now() - d) > 180 * 864e5, two = n => String(n).padStart(2, '0');
  const when = MONTHS[d.getUTCMonth()] + ' ' + String(d.getUTCDate()).padStart(2) + ' ' + (old ? ' ' + d.getUTCFullYear() : two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()));
  return (e.isDir ? 'dr-xr-xr-x' : '-r--r--r--') + ' 1 mediarr mediarr ' + String(e.size || 0).padStart(13) + ' ' + when + ' ' + e.name;
}
const factLine = e => 'type=' + (e.isDir ? 'dir' : 'file') + ';' + (e.isDir ? '' : 'size=' + (e.size || 0) + ';') + (e.mtime ? 'modify=' + stamp(e.mtime) + ';' : '') + 'perm=' + (e.isDir ? 'el' : 'r') + '; ' + e.name;

function createFtpServer (d) {
  const CERT = path.join(d.dataDir, 'ftp-cert.json');
  let server = null, running = null, error = '', cert = null, starting = Promise.resolve();
  const sockets = new Set(), sessions = new Set(), ports = new Set(), counted = new Map();
  const ticketKeys = crypto.randomBytes(48);

  const settings = () => Object.assign({}, DEFAULTS, d.readConfig().ftp || {});
  function checkSettings (b) {
    const c = settings(), port = v => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0; };
    if (typeof b.enabled === 'boolean') c.enabled = b.enabled;
    for (const [k, label] of [['port', 'The port'], ['pasvMin', 'The first transfer port'], ['pasvMax', 'The last transfer port']]) {
      if (b[k] == null) continue;
      if (!port(b[k])) throw new Error(label + ' must be a number from 1 to 65535');
      c[k] = port(b[k]);
    }
    if (c.pasvMax < c.pasvMin) throw new Error('The last transfer port must not be below the first');
    if (c.pasvMax - c.pasvMin > 999) throw new Error('Use at most 1000 transfer ports');
    if (c.port >= c.pasvMin && c.port <= c.pasvMax) throw new Error('The port must be outside the transfer ports');
    if (c.port === d.webPort || (d.webPort >= c.pasvMin && d.webPort <= c.pasvMax)) throw new Error('Port ' + d.webPort + ' is used by MEDIARR itself');
    if (b.pasvHost != null) {
      const h = String(b.pasvHost).trim();
      if (h && !/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(h)) throw new Error('The public address must be a name such as ftp.example.com or an IPv4 address');
      c.pasvHost = h;
    }
    if (b.access === 'all' || b.access === 'admins') c.access = b.access;
    if (b.files === 'videos' || b.files === 'all') c.files = b.files;
    for (const k of ['certFile', 'keyFile']) if (b[k] != null) c[k] = String(b[k]).trim().slice(0, 1000);
    if (!!c.certFile !== !!c.keyFile) throw new Error('Give both the certificate file and its key file, or neither');
    return c;
  }

  /* ---------- certificate ---------- */
  function ownCertificate (c) {
    let v = null;
    try { v = JSON.parse(fs.readFileSync(CERT, 'utf8')); new crypto.X509Certificate(v.cert); } catch (_) { v = null; }
    const names = ['mediarr'].concat(c.pasvHost ? [c.pasvHost] : []);
    if (v && v.key && new crypto.X509Certificate(v.cert).validTo && Date.parse(new crypto.X509Certificate(v.cert).validTo) > Date.now()) return v;
    v = makeCertificate(names);
    fs.writeFileSync(CERT, JSON.stringify(v), { mode: 0o600 });
    return v;
  }
  function loadCertificate (c) {
    let tag, v;
    if (c.certFile) {
      const at = f => { try { return fs.statSync(f).mtimeMs; } catch (e) { throw new Error('Could not read ' + f + ' (' + (e.code || e.message) + ')'); } };
      tag = [c.certFile, at(c.certFile), c.keyFile, at(c.keyFile)].join('|');
      if (cert && cert.tag === tag) return cert;
      try { v = { cert: fs.readFileSync(c.certFile, 'utf8'), key: fs.readFileSync(c.keyFile, 'utf8') }; } catch (e) { throw new Error('Could not read the certificate files (' + (e.code || e.message) + ')'); }
      try { tls.createSecureContext(v); } catch (_) { throw new Error('The certificate and key files don’t belong together, or aren’t PEM files'); }
    } else {
      tag = 'own'; if (cert && cert.tag === tag) return cert;
      v = ownCertificate(c);
    }
    const x = new crypto.X509Certificate(v.cert);
    cert = { tag, cert: v.cert, key: v.key, own: !c.certFile, fingerprint: x.fingerprint256, validTo: Date.parse(x.validTo) || 0 };
    return cert;
  }
  // Do the TLS handshake on an accepted connection. Every connection shares the ticket keys, so a data connection
  // can resume the control connection's TLS session, which FTP programs expect.
  function secure (raw, done) {
    let over = false;
    const finish = (err, s) => { if (over) { if (s) s.destroy(); return; } over = true; if (err) raw.destroy(); done(err, s); };
    try {
      let k; try { k = loadCertificate(settings()); } catch (e) { if (!cert) throw e; k = cert; }     // a renewal caught half-way: keep the old one
      const t = tls.createServer({ cert: k.cert, key: k.key, minVersion: 'TLSv1.2', ticketKeys, sessionIdContext: 'mediarr-ftp', handshakeTimeout: DATA_WAIT_MS },
        // TLS 1.3 sends its session tickets right after this event. Ending the connection before they are out would
        // drop the closing message, and the other side would take the transfer for cut off: wait one turn.
        s => setImmediate(() => finish(null, s)));
      t.on('tlsClientError', e => finish(e));
      raw.once('close', () => finish(new Error('closed')));
      t.emit('connection', raw);
    } catch (e) { finish(e); }
  }

  /* ---------- the files ---------- */
  const configured = () => { const w = d.readConfig().webdav || {}; return d.isLocal() || !!(w.url && w.username); };
  const isVideo = e => d.videoExt.includes((e.name.split('.').pop() || '').toLowerCase()) || /^video\//i.test(e.ctype || '');
  const shown = e => !!e.name && !e.name.startsWith('.') && !/[\0\r\n\\/]/.test(e.name) && (e.isDir || settings().files === 'all' || isVideo(e));
  const localPath = segs => { const root = d.localRoot(); if (!root) throw new Error('Downloads aren’t set up'); return path.join(root, ...segs); };
  const davCache = new Map();
  async function rawList (segs) {
    if (!configured()) throw new Error('Downloads aren’t set up');
    if (d.isLocal()) {
      const dir = localPath(segs), names = await fs.promises.readdir(dir), out = [];
      for (let i = 0; i < names.length; i += 64) {
        out.push(...await Promise.all(names.slice(i, i + 64).map(async name => {
          try { const st = await fs.promises.stat(path.join(dir, name)); return st.isDirectory() || st.isFile() ? { name, isDir: st.isDirectory(), size: st.isFile() ? st.size : 0, mtime: st.mtimeMs } : null; } catch (_) { return null; }
        })));
      }
      return out.filter(Boolean);
    }
    const w = d.readConfig().webdav, key = JSON.stringify([w.url, w.folder, w.username, segs]), hit = davCache.get(key);
    if (hit && Date.now() - hit.at < LIST_TTL) return hit.p;
    const p = d.webdavEntries(segs.join('/')); davCache.set(key, { at: Date.now(), p }); p.catch(() => davCache.delete(key));
    if (davCache.size > 200) for (const [k, v] of davCache) if (Date.now() - v.at > LIST_TTL) davCache.delete(k);
    return p;
  }
  const list = async segs => (await rawList(segs)).filter(shown).sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name));
  async function stat (segs) {
    if (!segs.length) return { name: '/', isDir: true, size: 0, mtime: 0 };
    let e;
    if (d.isLocal()) {
      let st; try { st = await fs.promises.stat(localPath(segs)); } catch (_) { return null; }
      e = { name: segs[segs.length - 1], isDir: st.isDirectory(), size: st.isFile() ? st.size : 0, mtime: st.mtimeMs };
      if (!st.isDirectory() && !st.isFile()) return null;
    } else e = (await rawList(segs.slice(0, -1))).find(x => x.name === segs[segs.length - 1]);
    return e && shown(e) ? e : null;
  }
  const open = async (segs, start) => d.isLocal() ? fs.createReadStream(localPath(segs), { start, highWaterMark: 1 << 18 }) : d.webdavOpen(segs.join('/'), start);

  /* ---------- one connection ---------- */
  function connection (raw) {
    sockets.add(raw); raw.once('close', () => sockets.delete(raw));
    const ip = plainIp(raw.remoteAddress);
    if (sessions.size >= MAX_SESSIONS || [...sessions].filter(x => x.ip === ip).length >= MAX_PER_IP) { raw.on('error', () => {}); raw.resume(); raw.end('421 Too many connections\r\n'); setTimeout(() => raw.destroy(), 2000).unref(); return; }
    const s = { ip, since: Date.now(), user: '', file: '', bytes: 0, sock: raw };
    let sock = raw, encrypted = false, prot = false, me = null, hash = '', asked = '', fails = 0, cwd = [], rest = 0, buf = '', queue = 0;
    let pasv = null, xfer = null, chain = Promise.resolve(), closed = false, timer = null;
    sessions.add(s);
    const reply = t => { if (!closed && sock.writable) sock.write(t + '\r\n'); };
    const bye = t => { if (t) reply(t); if (!closed) sock.end(); setTimeout(() => sock.destroy(), 2000).unref(); };
    const idle = () => { clearTimeout(timer); timer = setTimeout(() => { if (xfer) return idle(); bye('421 Closing the idle connection'); }, me ? IDLE_MS : LOGIN_MS); timer.unref(); };
    function dropPasv () { if (pasv) { const p = pasv; pasv = null; p.close(); } }
    function close () { if (closed) return; closed = true; clearTimeout(timer); dropPasv(); if (xfer) xfer.abort(); sessions.delete(s); }
    s.kill = () => { close(); sock.destroy(); };
    function attach (sk) {
      sock = s.sock = sk; sk.setNoDelay(true); sk.setKeepAlive(true, 60000);
      sk.on('error', () => {}); sk.on('close', () => { if (sock === sk) close(); });
      sk.on('data', onData);
    }
    function onData (chunk) {
      idle(); buf += chunk.toString('latin1');
      let i;
      while (!closed && (i = buf.indexOf('\n')) >= 0) {
        // telnet bytes some programs send before ABOR are dropped
        const line = Buffer.from(buf.slice(0, i).replace(/\r$/, ''), 'latin1').toString('utf8').replace(/^[^A-Za-z]+/, ''); buf = buf.slice(i + 1);
        const m = /^([A-Za-z]{3,4})(?: (.*))?$/s.exec(line), cmd = m ? m[1].toUpperCase() : '', arg = m ? m[2] || '' : '';
        if (cmd === 'AUTH' && !encrypted) { if (startTls(arg)) return; continue; }
        if (xfer && (cmd === 'ABOR' || cmd === 'NOOP' || cmd === 'STAT')) { if (cmd === 'ABOR') { xfer.abort(); chain = chain.then(() => reply('226 Stopped')); } else reply(cmd === 'NOOP' ? '200 OK' : '213 Sending ' + s.file); continue; }
        if (++queue > MAX_QUEUE) return bye('421 Too many commands at once');
        chain = chain.then(() => closed ? null : run(cmd, arg)).catch(e => reply('451 ' + clean(e.message))).finally(() => { queue--; });
      }
      if (buf.length > MAX_LINE) { buf = ''; bye('500 Line too long'); }
    }
    function startTls (arg) {
      if (!/^(TLS|TLS-C|SSL)$/i.test(arg)) { reply('504 Use AUTH TLS'); return false; }
      // anything sent ahead in the clear must not be taken for encrypted commands
      if (buf.length || queue) { buf = ''; bye('421 Unexpected data before encryption'); return true; }
      const r = sock; r.removeListener('data', onData); r.write('234 Starting TLS\r\n'); sock = s.sock = r;
      secure(r, (err, t) => { if (err || closed) { close(); r.destroy(); return; } encrypted = true; attach(t); idle(); });
      return true;
    }
    const clean = t => String(t || 'Failed').replace(/[\r\n]+/g, ' ').slice(0, 200);
    const allowed = u => u && d.userApproved(u) && (settings().access === 'all' || u.role === 'admin');

    async function login (pass) {
      const name = asked; asked = '';
      if (!name) return reply('503 Send USER first');
      if (d.loginBlocked(ip, name)) { d.logError('ftp', 'login refused: locked out after repeated failures', 'ip=' + ip + ' user=' + name.slice(0, 40)); return bye('421 Too many failed logins. Try again later'); }
      const u = d.findUser(name);
      if (!(await d.verifyPassword(pass, u && u.salt, u && u.hash))) {
        const locked = d.loginFailed(ip, name);
        d.logError('ftp', 'failed login', 'ip=' + ip + ' user=' + name.slice(0, 40) + (locked ? ' — locked for ' + locked + 's' : ''));
        if (locked) d.notify('login', '🔒 Login lockout', 'Repeated failed FTP logins for "' + name.slice(0, 40) + '" from ' + ip, 'bad');
        await new Promise(r => setTimeout(r, 1000));
        return ++fails >= 3 || locked ? bye('421 Too many failed logins') : reply('530 Wrong username or password');
      }
      d.loginSucceeded(ip, name);
      if (!allowed(u)) { d.logError('ftp', 'login refused: this account may not use FTP', 'ip=' + ip + ' user=' + u.username); return bye('530 This account may not use the FTP server'); }
      me = u; hash = u.hash; s.user = u.username; cwd = []; idle();
      reply('230 Welcome, ' + clean(u.username) + '. This server is read-only');
    }

    /* data connections: passive only, from the same address, always TLS */
    async function passive () {
      dropPasv();
      const c = settings(), all = []; for (let p = c.pasvMin; p <= c.pasvMax; p++) if (!ports.has(p)) all.push(p);
      const at = Math.floor(Math.random() * Math.max(1, all.length));
      for (let i = 0; i < all.length; i++) {
        const port = all[(at + i) % all.length]; if (ports.has(port)) continue;
        ports.add(port);
        const srv = net.createServer({ pauseOnConnect: false });
        const ok = await new Promise(r => { srv.once('error', () => r(false)); srv.listen(port, d.host, () => r(true)); });
        if (!ok) { ports.delete(port); continue; }
        if (closed) { srv.close(); ports.delete(port); return 0; }
        const p = { ready: null, sock: null };
        let settle; p.ready = new Promise(r => { settle = r; });
        const free = () => { clearTimeout(p.timer); if (srv.listening) srv.close(); ports.delete(port); };
        p.close = () => { free(); if (p.sock) p.sock.destroy(); settle({ err: 'No data connection' }); };
        p.timer = setTimeout(() => { free(); settle({ err: 'No data connection: is port ' + port + ' open?' }); }, DATA_WAIT_MS); p.timer.unref();
        srv.on('error', () => {});
        srv.on('connection', x => {
          x.on('error', () => {});
          if (p.sock || plainIp(x.remoteAddress) !== ip) return x.destroy();
          p.sock = x; free();
          secure(x, (err, t) => { if (err) return settle({ err: 'The data connection could not be encrypted' }); t.on('error', () => {}); p.sock = t; settle({ sock: t }); });
        });
        pasv = p;
        return port;
      }
      return 0;
    }
    async function transfer (what, makeStream, onStart) {
      if (!prot) { dropPasv(); return reply('521 Transfers must be encrypted: send PROT P'); }
      if (!pasv) return reply('425 Use PASV or EPSV first');
      const p = pasv; pasv = null;
      reply('150 Opening the data connection');
      let src = null, stopped = false, finish;
      const over = new Promise(r => { finish = r; });
      xfer = { abort: () => { stopped = true; p.close(); if (src) src.destroy(); finish(); } };
      s.file = what;
      try {
        const r = await p.ready; if (stopped) return reply('426 Transfer stopped');
        if (r.err) return reply('425 ' + r.err);
        const out = r.sock; let failure = '';
        try { src = await makeStream(); } catch (e) { out.destroy(); return reply('550 ' + clean(readable(e))); }
        if (stopped) { src.destroy(); return reply('426 Transfer stopped'); }
        if (onStart) onStart();
        out.setTimeout(STALL_MS, () => { failure = failure || 'The other side stopped receiving'; out.destroy(); });
        out.resume();
        out.on('close', () => { if (!out.writableFinished) failure = failure || 'The data connection was closed'; finish(); });
        src.on('error', e => { failure = readable(e); out.destroy(); });
        src.on('aborted', () => { failure = 'The source stopped sending'; out.destroy(); });
        src.on('data', b => { s.bytes += b.length; });
        src.pipe(out);
        await over;
        src.destroy();
        reply(stopped ? '426 Transfer stopped' : failure ? '426 ' + clean(failure) : '226 Done');
      } finally { xfer = null; s.file = ''; p.close(); }
    }
    const readable = e => ({ ENOENT: 'Not found', EACCES: 'No permission to read this', EPERM: 'No permission to read this', ENOTDIR: 'Not a folder' }[e && e.code] || (e && e.message) || 'Failed');
    const sendText = lines => () => { const { Readable } = require('stream'); return Readable.from([Buffer.from(lines.length ? lines.join('\r\n') + '\r\n' : '')], { objectMode: false }); };
    const quote = segs => '"' + ('/' + segs.join('/')).replace(/"/g, '""') + '"';
    const target = async (arg, dir) => {
      const segs = segments(cwd, arg); if (!segs) return null;
      const e = await stat(segs); return e && (dir == null || e.isDir === dir) ? { segs, e } : null;
    };

    async function run (cmd, arg) {
      switch (cmd) {
        case 'QUIT': return bye('221 Goodbye');
        case 'NOOP': return reply('200 OK');
        case 'SYST': return reply('215 UNIX Type: L8');
        case 'FEAT': return reply('211-Features\r\n AUTH TLS\r\n PBSZ\r\n PROT\r\n EPSV\r\n PASV\r\n UTF8\r\n SIZE\r\n MDTM\r\n REST STREAM\r\n MLST type*;size*;modify*;perm*;\r\n TVFS\r\n211 End');
        case 'OPTS': return reply(/^UTF-?8( ON)?$/i.test(arg) ? '200 UTF-8 is always on' : /^MLST/i.test(arg) ? '200 MLST OPTS type;size;modify;perm;' : '501 Unknown option');
        case 'HELP': return reply('214 MEDIARR FTP server: encrypted (AUTH TLS), read-only');
        case 'AUTH': return reply('503 Already encrypted');
        case 'PBSZ': return reply(encrypted ? '200 PBSZ=0' : '503 Send AUTH TLS first');
        case 'PROT': if (!encrypted) return reply('503 Send AUTH TLS first'); if (/^P$/i.test(arg)) { prot = true; return reply('200 Transfers are encrypted'); } return reply('534 Transfers must be encrypted: use PROT P');
        case 'CCC': return reply('534 The connection stays encrypted');
      }
      if (!encrypted) return reply('530 This server needs encryption: choose "explicit FTP over TLS" in your FTP program');
      if (cmd === 'USER') { if (me) return reply('530 Already logged in'); asked = arg.trim(); return reply('331 Password please'); }
      if (cmd === 'PASS') return me ? reply('230 Already logged in') : login(arg);
      if (!me) return reply(cmd ? '530 Log in first' : '500 Unknown command');
      // the account was removed, its password changed, or its access taken away
      const u = d.findUser(me.username);
      if (!allowed(u) || u.hash !== hash) return bye('421 This login is no longer valid');
      me = u;
      if (cmd !== 'REST' && cmd !== 'RETR' && cmd !== 'PASV' && cmd !== 'EPSV') rest = 0;
      switch (cmd) {
        case 'TYPE': return reply(/^(I|A|A N|L 8)$/i.test(arg.trim()) ? '200 OK' : '504 Unknown type');
        case 'MODE': return reply(/^S$/i.test(arg) ? '200 OK' : '504 Only stream mode');
        case 'STRU': return reply(/^F$/i.test(arg) ? '200 OK' : '504 Only file structure');
        case 'CLNT': case 'ALLO': case 'ACCT': return reply('200 OK');
        case 'PWD': case 'XPWD': return reply('257 ' + quote(cwd));
        case 'CDUP': case 'XCUP': cwd = cwd.slice(0, -1); return reply('250 Now in ' + quote(cwd));
        case 'CWD': case 'XCWD': {
          const t = await target(arg, true); if (!t) return reply('550 No such folder');
          cwd = t.segs; return reply('250 Now in ' + quote(cwd));
        }
        case 'SIZE': { const t = await target(arg, false); return reply(t ? '213 ' + t.e.size : '550 No such file'); }
        case 'MDTM': { const t = await target(arg, false); return reply(t && t.e.mtime ? '213 ' + stamp(t.e.mtime) : '550 No such file'); }
        case 'MLST': { const t = await target(arg); return reply(t ? '250-Listing\r\n ' + factLine(Object.assign({}, t.e, { name: '/' + t.segs.join('/') })) + '\r\n250 End' : '550 Not found'); }
        case 'STAT': return reply('211 Logged in as ' + clean(me.username) + ', encrypted');
        case 'REST': { if (!/^\d{1,15}$/.test(arg)) return reply('501 A number, please'); rest = Number(arg); return reply('350 Starting at ' + rest); }
        case 'EPSV': {
          if (/^ALL$/i.test(arg)) return reply('200 OK');
          const p = await passive(); return reply(p ? '229 Entering Extended Passive Mode (|||' + p + '|)' : '421 All transfer ports are in use');
        }
        case 'PASV': {
          let host = settings().pasvHost || plainIp(sock.localAddress);
          if (!net.isIPv4(host)) { try { host = (await dns.promises.lookup(host, { family: 4 })).address; } catch (_) { host = ''; } }
          if (!net.isIPv4(host)) return reply('425 Use EPSV');
          const p = await passive(); return reply(p ? '227 Entering Passive Mode (' + host.split('.').concat(p >> 8, p & 255).join(',') + ')' : '421 All transfer ports are in use');
        }
        case 'PORT': case 'EPRT': return reply('502 Only passive mode: set your FTP program to "passive"');
        case 'LIST': case 'NLST': case 'MLSD': {
          if (cmd !== 'MLSD') arg = arg.replace(/^(?:-[A-Za-z0-9]+(?:\s+|$))+/, '');
          const t = await target(arg); if (!t || (cmd === 'MLSD' && !t.e.isDir)) { dropPasv(); return reply('550 No such folder'); }
          let items; try { items = t.e.isDir ? await list(t.segs) : [t.e]; } catch (e) { dropPasv(); return reply('550 ' + clean(readable(e))); }
          return transfer('', sendText(items.map(cmd === 'LIST' ? listLine : cmd === 'NLST' ? e => e.name : factLine)));
        }
        case 'RETR': {
          const start = rest; rest = 0;
          const t = await target(arg, false); if (!t) { dropPasv(); return reply('550 No such file'); }
          if (start > t.e.size) { dropPasv(); return reply('554 The file is shorter than that'); }
          const rel = t.segs.join('/'), key = me.username + '|' + rel, seen = counted.get(key), again = seen && Date.now() - seen < COUNT_ONCE_MS;
          if (!again && me.role !== 'admin' && me.dailyLimit > 0 && d.addsTodayCount(me.username) >= me.dailyLimit) { dropPasv(); return reply('550 Daily limit reached (' + me.dailyLimit + ')'); }
          const who = me, beat = setInterval(() => d.markActivity(who, 'downloading', rel), 30000); beat.unref();
          try {
            return await transfer(t.e.name, start === t.e.size ? sendText([]) : () => open(t.segs, start), () => {
              d.markActivity(who, 'downloading', rel);
              if (again) return;
              counted.set(key, Date.now());
              if (counted.size > 5000) for (const [k, v] of counted) if (Date.now() - v > COUNT_ONCE_MS) counted.delete(k);
              d.logAdd({ ts: Date.now(), username: who.username, role: who.role, service: 'webdav', type: 'download', title: t.e.name, year: '', ip });
            });
          } finally { clearInterval(beat); }
        }
        case 'ABOR': dropPasv(); return reply('226 Nothing to stop');
        case 'STOR': case 'STOU': case 'APPE': case 'DELE': case 'RMD': case 'XRMD': case 'MKD': case 'XMKD': case 'RNFR': case 'RNTO': case 'MFMT':
          dropPasv(); return reply('550 This server is read-only');
        default: return reply('502 Unknown command');
      }
    }
    attach(raw); idle(); reply('220 MEDIARR FTP server ready. Encryption is required');
  }

  /* ---------- on, off ---------- */
  const listenKey = c => c.port + '';
  function stop () {
    const old = server; server = null; running = null;
    for (const s of [...sessions]) s.kill();
    if (!old) return Promise.resolve();
    const done = new Promise(r => { old.close(() => r()); setTimeout(r, 3000).unref(); });
    for (const x of [...sockets]) x.destroy();         // also those still at the handshake, or being refused
    return done;
  }
  function apply () {
    starting = starting.then(async () => {
      const c = settings(); error = '';
      if (!c.enabled) { if (server) { await stop(); d.log('FTP server: off'); } return; }
      try { loadCertificate(c); } catch (e) { error = e.message; await stop(); d.logError('ftp', e.message, ''); return; }
      if (server && running === listenKey(c)) { if (c.access !== 'all') for (const s of [...sessions]) { const u = s.user && d.findUser(s.user); if (u && u.role !== 'admin') s.kill(); } return; }
      await stop();
      const srv = net.createServer(connection);
      await new Promise(r => {
        srv.once('error', e => { error = e.code === 'EADDRINUSE' ? 'Port ' + c.port + ' is already in use by another program' : e.code === 'EACCES' ? 'MEDIARR may not use port ' + c.port + '. Choose one above 1023' : e.message; d.logError('ftp', error, ''); r(); });
        srv.listen(c.port, d.host, () => { server = srv; running = listenKey(c); srv.on('error', e => d.logError('ftp', e.message, '')); d.log('FTP server (TLS): listening on port ' + c.port); r(); });
      });
    }).catch(e => { error = e.message; });
    return starting;
  }
  function status () {
    const c = settings(), w = d.readConfig().webdav || {}, local = d.isLocal();
    let k = null; try { k = cert || (c.enabled || fs.existsSync(CERT) ? loadCertificate(c) : null); } catch (_) {}
    return { ok: true, settings: c, listening: !!server, error, docker: process.env.MEDIARR_RUNTIME === 'docker', configured: configured(),
      source: !configured() ? '' : local ? path.join(d.localRoot() || '') : 'WebDAV: ' + String(w.url).replace(/\/\/[^/@]*@/, '//') + (w.folder ? ' / ' + w.folder : ''),
      certificate: k ? { own: k.own, fingerprint: k.fingerprint, validTo: k.validTo } : null,
      connections: [...sessions].filter(s => s.user).map(s => ({ user: s.user, ip: s.ip, since: s.since, file: s.file, bytes: s.bytes })) };
  }
  async function handle (req, res, u) {
    const sub = u.pathname.replace('/api/admin/ftp', '');
    if (sub === '' && req.method === 'GET') return d.sendJSON(res, 200, status());
    if (sub === '/settings' && req.method === 'POST') {
      let b = {}; try { b = JSON.parse((await d.readBody(req)) || '{}') || {}; } catch (_) {}
      let c; try { c = checkSettings(b); if (c.enabled) { const keep = cert; try { loadCertificate(c); } catch (e) { cert = keep; throw e; } } } catch (e) { return d.sendJSON(res, 400, { ok: false, message: e.message }); }
      const cur = d.readConfig(); cur.ftp = c; d.writeConfig(cur);
      await apply();
      const st = status(); return d.sendJSON(res, 200, Object.assign(st, { ok: !error, message: error }));
    }
    if (sub === '/certificate' && req.method === 'POST') {          // a new certificate of our own
      if (settings().certFile) return d.sendJSON(res, 400, { ok: false, message: 'MEDIARR is using your certificate file' });
      try { fs.unlinkSync(CERT); } catch (_) {}
      cert = null; try { loadCertificate(settings()); } catch (e) { return d.sendJSON(res, 500, { ok: false, message: e.message }); }
      return d.sendJSON(res, 200, status());
    }
    return false;
  }
  return { handle, start: () => { apply(); }, stop, status };
}

module.exports = { createFtpServer, makeCertificate, segments, listLine, DEFAULTS };
