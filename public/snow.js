/*
 * MEDIARR snow (v2.32): falling snow, plus snow resting on the MEDIARR wordmark and on top of the panels.
 * Follows the "Snow" appearance setting (Off / On / Christmas season = 1 December to 6 January), per account.
 * Loaded after appearance.js on every page (desktop, phone, music). Nothing here takes clicks or focus.
 * Lighter for people who ask their device for reduced motion; pauses while the tab is hidden.
 */
(function () {
  'use strict';
  if (window.MediarrSnow) return;
  var root = document.documentElement;
  var LOGOS = '.logo, .brand, .side-nav-brand, .wordmark, .v2brand';
  // the panels that get a ridge of snow along their top (sign-in, home page, search, phone, music)
  var PANELS = [
    '.authcard', '.card.border-0', '.uh-stat', '.uh-card', '.uh-row', '.uh-empty',
    '.filters', '.search-input', '.grid>.card', '.person-grid>.person-card', '.mcard', '.lib-item',
    '.umd-card', '.album-card', '.tile', '.cardx'
  ].join(',');

  /* A drift made to fit each panel: thick in the middle, tapering to nothing at the ends, irregular lumps on top,
     a flat base along the panel's edge and a few drips hanging over it. Different every time. */
  function rnd (a, b) { return a + Math.random() * (b - a); }
  function drift (w, h, opts) {
    opts = opts || {};
    w = Math.max(20, Math.round(w)); h = Math.max(6, h);
    var base = h * 0.64, maxT = base * 0.97, pts = [], x = 0, sc = h / 20;
    // mounds and dips one after another, so the top looks piled rather than smooth
    var hi = Math.random() < 0.5;
    while (x < w) { pts.push([x, hi]); hi = !hi; x += (hi ? rnd(10, 22) : rnd(16, 34)) * sc * (opts.full ? 0.8 : 1); }
    pts.push([w, false]);
    var top = pts.map(function (q, i) {
      var t = q[0] / w, taper = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, t))), opts.full ? 0.3 : 0.45);   // thinner towards the ends
      var y = base - maxT * (q[1] ? rnd(0.78, 1) : rnd(0.42, 0.62)) * taper;
      if (i === 0 || i === pts.length - 1) y = base - maxT * 0.1;
      return [q[0], y];
    });
    // smooth curve through the lumps (midpoint quadratic curves)
    var d = 'M0,' + base.toFixed(1) + ' L' + top[0][0] + ',' + top[0][1].toFixed(1);
    for (var i = 1; i < top.length; i++) {
      var mx = (top[i - 1][0] + top[i][0]) / 2, my = (top[i - 1][1] + top[i][1]) / 2;
      d += ' Q' + top[i - 1][0].toFixed(1) + ',' + top[i - 1][1].toFixed(1) + ' ' + mx.toFixed(1) + ',' + my.toFixed(1);
    }
    d += ' L' + w + ',' + top[top.length - 1][1].toFixed(1) + ' L' + w + ',' + base.toFixed(1);
    // drips over the edge, right to left along the base, away from the thin ends
    var drips = Math.max(0, Math.round(w / rnd(90, 170) * (opts.drips == null ? 1 : opts.drips))), xs = [];
    for (var k = 0; k < drips; k++) xs.push(rnd(w * 0.12, w * 0.88));
    xs.sort(function (a, b) { return b - a; });
    xs.forEach(function (cx) {
      var r = rnd(1.4, 2.6) * (h / 14), len = rnd(2.5, h - base + 1.5);
      d += ' L' + (cx + r).toFixed(1) + ',' + base.toFixed(1) + ' L' + (cx + r).toFixed(1) + ',' + (base + len - r).toFixed(1) +
        ' A' + r.toFixed(1) + ',' + r.toFixed(1) + ' 0 0 1 ' + (cx - r).toFixed(1) + ',' + (base + len - r).toFixed(1) + ' L' + (cx - r).toFixed(1) + ',' + base.toFixed(1);
    });
    d += ' Z';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#f3f7fb"/><stop offset="1" stop-color="#cfdceb"/></linearGradient></defs>' +
      '<path d="' + d + '" fill="#8ea7c0" opacity=".5" transform="translate(0,1)"/><path d="' + d + '" fill="url(#g)"/></svg>';
    return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  }
  var CSS = [
    '#mxSnow{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9300}',
    '.mx-cap{position:absolute;left:3px;right:3px;height:20px;top:-9px;pointer-events:none;z-index:3;background:no-repeat 0 0/100% 100%;filter:drop-shadow(0 1px 1px rgba(0,0,0,.2))}',
    // panels that clip what sticks out (posters, tab bars): the snow lies just inside their top edge, under badges and buttons
    '.mx-cap.in{top:0;left:0;right:0;z-index:auto}',
    // the wordmark: a drift on top of the letters, sized with the text
    '.mx-logo{position:absolute;left:0;width:100%;top:0;height:.44em;pointer-events:none;z-index:3;background:no-repeat 0 0/100% 100%;filter:drop-shadow(0 .03em .03em rgba(0,0,0,.25));-webkit-text-fill-color:initial}',
    '.mx-host{position:relative}',
    '@media (prefers-reduced-motion:reduce){#mxSnow{opacity:.7}}'
  ].join('\n');

  function inSeason (d) { d = d || new Date(); return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6); }
  function wanted () {
    var A = window.MediarrAppearance, p = A ? A.get() : {}, s = p.snow || 'season';
    return s === 'on' || (s === 'season' && inSeason());
  }

  /* ---------- falling snow ---------- */
  var cv = null, ctx = null, flakes = [], raf = 0, last = 0, W = 0, H = 0, DPR = 1;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  function size () {
    DPR = Math.min(2, window.devicePixelRatio || 1); W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var want = Math.round(Math.min(160, Math.max(28, W * H / 12000)) * (reduce.matches ? 0.35 : 1));
    while (flakes.length < want) flakes.push(flake(true));
    if (flakes.length > want) flakes.length = want;
  }
  function flake (anywhere) {
    var r = Math.random(), z = 0.35 + r * 0.65;   // nearer flakes are bigger, faster and brighter
    return { x: Math.random() * W, y: anywhere ? Math.random() * H : -10, r: 0.8 + z * 2.4, vy: (14 + z * 38) * (reduce.matches ? 0.4 : 1), sway: 6 + Math.random() * 18,
      ph: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 1.1, a: 0.35 + z * 0.55, star: z > 0.85 && Math.random() < 0.5, rot: Math.random() * Math.PI };
  }
  function drawStar (f) {
    ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.rot); ctx.strokeStyle = 'rgba(255,255,255,' + f.a + ')'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
    var r = f.r * 2.1; ctx.beginPath();
    for (var i = 0; i < 3; i++) { var a = i * Math.PI / 3; ctx.moveTo(-Math.cos(a) * r, -Math.sin(a) * r); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.stroke(); ctx.restore();
  }
  function frame (t) {
    raf = requestAnimationFrame(frame);
    var dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    ctx.clearRect(0, 0, W, H);
    var wind = Math.sin(t / 9000) * 8;
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.ph += f.sp * dt; f.y += f.vy * dt; f.x += (Math.sin(f.ph) * f.sway + wind) * dt; f.rot += dt * 0.4;
      if (f.y > H + 10 || f.x < -20 || f.x > W + 20) { flakes[i] = flake(false); flakes[i].x = Math.random() * W; continue; }
      if (f.star) drawStar(f);
      else { ctx.beginPath(); ctx.fillStyle = 'rgba(255,255,255,' + f.a + ')'; ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill(); }
    }
  }
  function startFall () {
    if (cv) return;
    cv = document.createElement('canvas'); cv.id = 'mxSnow'; cv.setAttribute('aria-hidden', 'true');
    ctx = cv.getContext('2d'); document.body.appendChild(cv); size();
    window.addEventListener('resize', size);
    if (!document.hidden) raf = requestAnimationFrame(frame);
  }
  function stopFall () {
    if (!cv) return;
    cancelAnimationFrame(raf); raf = 0; window.removeEventListener('resize', size); cv.remove(); cv = null; ctx = null; flakes = []; last = 0;
  }
  document.addEventListener('visibilitychange', function () {
    if (!cv) return;
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
  });

  /* ---------- snow resting on the logo and panels ---------- */
  function capOne (el, logo) {
    if (el.__mx || el.closest('.mx-skip')) return;
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.display === 'contents') return;
    el.__mx = 1;
    if (cs.position === 'static') { el.classList.add('mx-host'); el.__mxHost = 1; }
    var s = document.createElement('span'); s.className = logo ? 'mx-logo' : 'mx-cap'; s.setAttribute('aria-hidden', 'true');
    if (!logo && /hidden|clip/.test(cs.overflow + cs.overflowY)) {
      s.classList.add('in');
      s.style.height = Math.round(Math.max(10, Math.min(20, el.offsetHeight * 0.22))) + 'px';   // smaller on short bars
    }
    el.insertBefore(s, el.firstChild);
    if (!logo) paint(s);
    if (ro) ro.observe(s);
  }
  // draw (or redraw) a drift for its current size
  function paint (s) {
    var w = s.offsetWidth, h = s.offsetHeight;
    if (!w || !h) return;
    if (s.__w && Math.abs(s.__w - w) / s.__w < 0.25) return;   // small changes: the drawing just stretches
    s.__w = w;
    s.style.backgroundImage = drift(w, h, s.classList.contains('mx-logo') ? { full: true, drips: 0.7 } : null);
  }
  var ro = window.ResizeObserver ? new ResizeObserver(function (es) { es.forEach(function (e) { paint(e.target); }); }) : null;
  // a logo that was hidden (the sign-in one, say) is fitted again when it shows or changes size
  var logoRo = window.ResizeObserver ? new ResizeObserver(function (es) { es.forEach(function (e) { if (on) fitLogo(e.target); }); }) : null;
  // the wordmark's letters (its box can be much wider, and may hold a tagline): the drift lies on top of the capitals
  var measureCv = null;
  function capTopOffset (cs) {
    // how far below the top of an inline box the capitals start, from the font's own metrics
    try {
      measureCv = measureCv || document.createElement('canvas');
      var c = measureCv.getContext('2d'); c.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      var m = c.measureText('MEDIARR');
      if (m.fontBoundingBoxAscent && m.actualBoundingBoxAscent) return m.fontBoundingBoxAscent - m.actualBoundingBoxAscent;
    } catch (_) {}
    return parseFloat(cs.fontSize) * 0.2;
  }
  function fitLogo (el) {
    var s = el.querySelector(':scope>.mx-logo'); if (!s || !el.isConnected) return;
    var arr = Array.prototype.find.call(el.children, function (c) { return c !== s && /^arr$/i.test((c.textContent || '').trim()); });
    s.style.display = 'none';   // measure the letters only
    var r = document.createRange();
    if (arr) { r.setStart(el, 0); r.setEndAfter(arr); } else r.selectNodeContents(el);
    var rects = Array.prototype.slice.call(r.getClientRects()).filter(function (x) { return x.width > 1; });
    var eb = el.getBoundingClientRect();
    s.style.display = '';
    if (!rects.length) return;
    var first = rects[0], left = Math.min.apply(null, rects.filter(function (x) { return Math.abs(x.top - first.top) < first.height; }).map(function (x) { return x.left; }));
    var right = Math.max.apply(null, rects.filter(function (x) { return Math.abs(x.top - first.top) < first.height; }).map(function (x) { return x.right; }));
    var cs = getComputedStyle(arr || el), fs = parseFloat(cs.fontSize) || 16, z = parseFloat(getComputedStyle(root).zoom) || 1;
    var box = (arr || el).getBoundingClientRect();
    var capTop = (box.top - eb.top) / z + capTopOffset(cs);   // top of the capital letters, inside the logo
    var h = fs * 0.44;
    s.style.height = h + 'px';
    s.style.left = ((left - eb.left) / z - fs * 0.03) + 'px';
    s.style.width = ((right - left) / z + fs * 0.06) + 'px';
    s.style.top = (capTop + fs * 0.05 - h * 0.64) + 'px';   // the drift's base (64% down) rests just on the capitals
    paint(s);
  }
  function fitLogos () { document.querySelectorAll(LOGOS).forEach(fitLogo); }
  function capAll () {
    if (!on) return;
    // the innermost wordmark only (a .brand can hold a .logo and a tagline)
    document.querySelectorAll(LOGOS).forEach(function (el) { if (el.querySelector(LOGOS)) return; if (!el.__mx && logoRo) logoRo.observe(el); capOne(el, true); fitLogo(el); });
    document.querySelectorAll(PANELS).forEach(function (el) { if (!el.matches(LOGOS)) capOne(el, false); });
  }
  function uncapAll () {
    if (logoRo) logoRo.disconnect();
    document.querySelectorAll('.mx-cap,.mx-logo').forEach(function (s) { if (ro) ro.unobserve(s); var p = s.parentNode; s.remove(); if (p) { p.__mx = 0; if (p.__mxHost) { p.classList.remove('mx-host'); p.__mxHost = 0; } } });
  }
  var mo = null, moT = 0;
  function watch () {
    if (mo) return;
    // new panels appear all the time (searches, home rows, dialogs): cap them in batches
    mo = new MutationObserver(function () { if (!moT) moT = setTimeout(function () { moT = 0; capAll(); }, 250); });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  var on = false;
  function sync () {
    var want = wanted();
    if (want === on) { if (on) capAll(); return; }
    on = want;
    if (on) {
      if (!document.getElementById('mxStyle')) { var st = document.createElement('style'); st.id = 'mxStyle'; st.textContent = CSS; document.head.appendChild(st); }
      root.setAttribute('data-snow', '1'); startFall(); capAll(); watch();
      window.addEventListener('resize', fitLogos);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitLogos);
    } else {
      root.removeAttribute('data-snow'); stopFall(); uncapAll(); if (mo) { mo.disconnect(); mo = null; }
      window.removeEventListener('resize', fitLogos);
    }
  }
  function boot () {
    sync();
    if (window.MediarrAppearance && window.MediarrAppearance.onChange) window.MediarrAppearance.onChange(function () { sync(); });
    setInterval(function () { if ((window.MediarrAppearance && window.MediarrAppearance.get().snow || 'season') === 'season') sync(); }, 3600000);   // the season starts/ends
  }
  window.MediarrSnow = { sync: sync, inSeason: inSeason, isOn: function () { return on; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
