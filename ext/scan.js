// Stockfish Arrow — Scan mode.
// Reads a chessboard from the screen on any website (Discord Chess in the Park, a Discord
// screenshare, a YouTube or Twitch stream, any chess site) and draws Stockfish's arrows on it.
// Injected on demand (popup button or Alt+Shift+A). Runs in the top frame only.
(() => {
  'use strict';
  if (window.__sfaScan) { window.__sfaScan.toggle(); return; }

  const V = globalThis.SFAVision, Chess = globalThis.SFA_Chess, Explain = globalThis.SFA_Explain;
  const OPENINGS = globalThis.SFA_OPENINGS || {};
  const FILES = 'abcdefgh';
  const HOST = location.hostname;
  const SCAN_MS = 650;

  // ---------------------------------------------------------------- state
  let on = true, paused = false;
  let grid = null; // board rectangle in CSS pixels {x, y, size}
  let ch = null; // the position we are tracking
  let flipped = false;
  let model = null; // learned pieces for this site
  let baseTpl = null; // silhouettes from the bundled piece set
  let lines = {}, reqId = 900000 + Math.floor(Math.random() * 1000), searchedFen = '';
  let lastSig = '', stableSig = '', unexplained = 0, lost = 0;
  let lastMove = null;
  let timer = 0, busy = false;
  let editing = false;
  let showFor = 'auto'; // 'auto' = side to move, 'w', 'b'
  let settings = { depth: 16, multipv: 3 };
  let status = 'Looking for a chessboard…';

  // ---------------------------------------------------------------- DOM
  const rootEl = document.createElement('div');
  rootEl.className = 'sfs-root';
  rootEl.innerHTML = `
    <div class="sfs-board" hidden>
      <svg class="sfs-arrows" viewBox="0 0 800 800" preserveAspectRatio="none">
        <defs>
          <filter id="sfs-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter>
        </defs>
        <g class="sfs-g"></g>
      </svg>
      <div class="sfs-frame"><i></i><i></i><i></i><i></i></div>
      <div class="sfs-edit" hidden></div>
    </div>
    <div class="sfs-select" hidden><div class="sfs-select-tip">Drag a box around the chessboard <kbd>Esc</kbd> to cancel</div><div class="sfs-select-box"></div></div>
    <div class="sfs-panel">
      <div class="sfs-head">
        <svg viewBox="0 0 64 64" width="22" height="22"><rect width="64" height="64" rx="13" fill="#312e2b"/><path d="M15 49 38 26" stroke="#81b64c" stroke-width="8" stroke-linecap="round"/><path d="M51 13 29 19 45 35Z" fill="#81b64c"/></svg>
        <b>Scan</b><span class="sfs-dot"></span><span class="sfs-status"></span>
        <button class="sfs-x" title="Close (Alt+Shift+A)">✕</button>
      </div>
      <div class="sfs-main">
        <div class="sfs-evalrow"><span class="sfs-eval">–</span><span class="sfs-best"></span><span class="sfs-depth"></span></div>
        <div class="sfs-why"></div>
        <div class="sfs-opening"></div>
      </div>
      <div class="sfs-btns">
        <button data-a="reselect" title="Pick the board again">⌖ Board</button>
        <button data-a="flip" title="Flip the board">⇅ Flip</button>
        <button data-a="side" title="Whose arrows to show">◐ <span class="sfs-side">Side to move</span></button>
        <button data-a="edit" title="Fix a square">✎ Fix</button>
        <button data-a="fen" title="Copy the position as FEN">⧉ FEN</button>
        <button data-a="pause" title="Pause scanning">❚❚</button>
      </div>
      <button class="sfs-coach-btn" data-a="coach">💬 Ask the Coach</button>
      <div class="sfs-coach" hidden></div>
    </div>`;
  document.documentElement.appendChild(rootEl);
  const $ = (s) => rootEl.querySelector(s);
  const boardEl = $('.sfs-board'), gEl = $('.sfs-g'), panel = $('.sfs-panel'), editEl = $('.sfs-edit');

  // ---------------------------------------------------------------- helpers
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function setStatus(t, kind) {
    status = t;
    $('.sfs-status').textContent = t;
    $('.sfs-dot').className = 'sfs-dot ' + (kind || (paused ? 'pause' : grid ? 'live' : 'wait'));
  }
  function placeBoard() {
    if (!grid) { boardEl.hidden = true; return; }
    boardEl.hidden = false;
    Object.assign(boardEl.style, { left: grid.x + 'px', top: grid.y + 'px', width: grid.size + 'px', height: grid.size + 'px' });
  }
  // keep the whole panel on screen (the Coach makes it taller)
  function fitPanel() {
    requestAnimationFrame(() => {
      const r = panel.getBoundingClientRect();
      if (r.bottom > innerHeight - 8) panel.style.top = Math.max(8, innerHeight - 8 - r.height) + 'px';
    });
  }
  function placePanel() {
    if (panel.dataset.moved) return;
    const W = innerWidth, pw = 300;
    let left = grid ? grid.x + grid.size + 14 : W - pw - 16;
    if (left + pw > W - 8) left = grid ? Math.max(8, grid.x - pw - 14) : 8;
    if (grid && left + pw > grid.x && left < grid.x + grid.size) left = W - pw - 8; // no room: sit at the edge
    panel.style.left = Math.max(8, left) + 'px';
    panel.style.top = Math.max(8, grid ? grid.y : 80) + 'px';
    fitPanel();
  }

  // Ask the extension for a screenshot of the visible tab, as pixels.
  // A screenshot with our arrows hidden for a moment, for when something under them changed.
  async function cleanCapture() {
    const svg = $('.sfs-arrows');
    svg.style.visibility = 'hidden';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await sleep(40);
    const saved = drawn; drawn = [];
    try { return await capture(); } finally { svg.style.visibility = ''; drawn = saved; }
  }
  async function capture() {
    if (document.visibilityState !== 'visible') return null;
    const res = await chrome.runtime.sendMessage({ type: 'scan-capture' }).catch(() => null);
    if (!res || !res.url) return null;
    const blob = await (await fetch(res.url)).blob();
    const bmp = await createImageBitmap(blob);
    const k = bmp.width / innerWidth; // device pixels per CSS pixel
    return { bmp, k };
  }
  function pixels(bmp, sx, sy, sw, sh) {
    sx = Math.max(0, Math.floor(sx)); sy = Math.max(0, Math.floor(sy));
    sw = Math.min(bmp.width - sx, Math.ceil(sw)); sh = Math.min(bmp.height - sy, Math.ceil(sh));
    const c = new OffscreenCanvas(sw, sh), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
    const d = g.getImageData(0, 0, sw, sh);
    return { img: { data: d.data, width: sw, height: sh }, ox: sx, oy: sy };
  }

  async function buildTemplates() {
    const P = globalThis.SFA_PIECES || {};
    const c = new OffscreenCanvas(32, 32), g = c.getContext('2d', { willReadFrequently: true });
    const out = [];
    for (const t of 'KQRBNP') {
      const src = P['w' + t.toLowerCase()];
      if (!src) continue;
      // SVG can't go through createImageBitmap, so decode it with an <img>
      const bmp = await new Promise((r) => { const im = new Image(); im.onload = () => r(im); im.onerror = () => r(null); im.src = src; });
      if (!bmp) continue;
      g.clearRect(0, 0, 32, 32);
      const sz = 32 / 0.86, off = (-32 * 0.07) / 0.86;
      g.drawImage(bmp, off, off, sz, sz);
      out.push({ type: t, data: g.getImageData(0, 0, 32, 32).data });
    }
    return V.templatesFrom(out);
  }
  async function loadModel() {
    const key = 'scanModel:' + HOST;
    const st = await chrome.storage.local.get(key).catch(() => ({}));
    const m = st[key];
    if (!m) return null;
    const arr = (xs) => (xs || []).map((s) => ({ v: Float32Array.from(s.v), w: s.w, h: s.h }));
    return { K: arr(m.K), Q: arr(m.Q), R: arr(m.R), B: arr(m.B), N: arr(m.N), P: arr(m.P), wv: m.wv, bv: m.bv, cv: m.cv };
  }
  function saveModel() {
    if (!model) return;
    const ser = (xs) => xs.map((s) => ({ v: Array.from(s.v, (x) => (x ? 1 : 0)), w: +s.w.toFixed(3), h: +s.h.toFixed(3) }));
    chrome.storage.local.set({ ['scanModel:' + HOST]: { K: ser(model.K), Q: ser(model.Q), R: ser(model.R), B: ser(model.B), N: ser(model.N), P: ser(model.P), wv: model.wv, bv: model.bv, cv: model.cv } }).catch(() => {});
  }

  // ---------------------------------------------------------------- arrows (our own neon style)
  function center(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return [(flipped ? 7 - f : f) * 100 + 50, (flipped ? r : 7 - r) * 100 + 50];
  }
  const P = (p) => p[0].toFixed(1) + ',' + p[1].toFixed(1);
  const unit = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  let drawn = []; // geometry of what is on screen, so scans ignore those pixels
  function geom(uci, w) {
    const from = uci.slice(0, 2), to = uci.slice(2, 4);
    const A = center(from), B = center(to);
    const df = Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0])), dr = Math.abs(+from[1] - +to[1]);
    const knight = (df === 1 && dr === 2) || (df === 2 && dr === 1);
    const pts = knight ? [A, Math.abs(B[0] - A[0]) > Math.abs(B[1] - A[1]) ? [B[0], A[1]] : [A[0], B[1]], B] : [A, B];
    const u = unit(pts[pts.length - 2], B), n = [-u[1], u[0]], v = unit(A, pts[1]);
    const tip = [B[0] - u[0] * 8, B[1] - u[1] * 8];
    const hl = w * 2.2, hh = w * 1.45;
    const base = [tip[0] - u[0] * hl, tip[1] - u[1] * hl];
    const neck = [base[0] + u[0] * w * 0.42, base[1] + u[1] * w * 0.42];
    const tail = [A[0] + v[0] * 22, A[1] + v[1] * 22];
    let d = `M${P(tail)}`;
    if (knight) { const C = pts[1]; d += ` L${P([C[0] - v[0] * 24, C[1] - v[1] * 24])} Q${P(C)} ${P([C[0] + u[0] * 24, C[1] + u[1] * 24])}`; }
    d += ` L${P(neck)}`;
    const head = [[base[0] + n[0] * hh, base[1] + n[1] * hh], tip, [base[0] - n[0] * hh, base[1] - n[1] * hh], neck];
    return { d, head: head.map(P).join(' '), tri: head.slice(0, 3), pts: [tail, ...pts.slice(1, -1), neck], tip, tail, w, hh };
  }
  const RANK = [null, { c: '#81b64c', w: 26 }, { c: '#48c1f9', w: 18 }, { c: '#f7c631', w: 15 }];
  function drawArrows(list) {
    drawn = [];
    let html = '';
    list.forEach((a, i) => {
      const s = RANK[a.rank] || RANK[3], g = geom(a.uci, s.w);
      g.chip = a.rank > 1;
      drawn.push(g);
      const id = 'sfsg' + i;
      const op = a.rank === 1 ? 0.95 : 0.78;
      html += `<g class="sfs-arrow sfs-r${a.rank}" opacity="${op}">
        <defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${g.tail[0]}" y1="${g.tail[1]}" x2="${g.tip[0]}" y2="${g.tip[1]}"><stop offset="0" stop-color="${mix(s.c, '#000', 0.25)}"/><stop offset=".6" stop-color="${s.c}"/><stop offset="1" stop-color="${mix(s.c, '#fff', 0.3)}"/></linearGradient></defs>
        <path d="${g.d}" fill="none" stroke="${mix(s.c, '#000', 0.5)}" stroke-width="${s.w + 5}" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/>
        <polygon points="${g.head}" fill="${mix(s.c, '#000', 0.5)}" stroke="${mix(s.c, '#000', 0.5)}" stroke-width="5" stroke-linejoin="round" opacity=".8"/>
        <path d="${g.d}" fill="none" stroke="url(#${id})" stroke-width="${s.w}" stroke-linecap="round" stroke-linejoin="round"/>
        <polygon points="${g.head}" fill="url(#${id})"/>
        <path d="${g.d}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="${(s.w * 0.25).toFixed(1)}" stroke-linecap="round" transform="translate(-1.2,-1.2)"/>
        ${a.rank === 1 ? `<path class="sfs-flow" d="${g.d}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="${(s.w * 0.3).toFixed(1)}" stroke-linecap="round" stroke-dasharray="1 26"/><polygon class="sfs-shine" points="${g.head}" fill="#fff" fill-opacity=".0"/>` : ''}
      </g>`;
      if (a.rank > 1) html += `<g class="sfs-chip"><circle cx="${g.tail[0]}" cy="${g.tail[1]}" r="13" fill="${s.c}" stroke="#1d1c1a" stroke-width="2"/><text x="${g.tail[0]}" y="${g.tail[1] + 5}" text-anchor="middle" font-size="15" font-weight="800" fill="#fff">${a.rank}</text></g>`;
    });
    gEl.innerHTML = html;
    // best move on top: reorder so rank 1 is drawn last
    const best = gEl.querySelector('.sfs-r1');
    if (best) gEl.appendChild(best);
  }
  function mix(h, to, t) {
    const hx = (x) => { const n = parseInt(x.slice(1).padEnd(6, x.slice(1)), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
    const a = hx(h), b = to === '#000' ? [0, 0, 0] : to === '#fff' ? [255, 255, 255] : hx(to);
    return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
  }
  // Is a board pixel (in board units 0..800) covered by one of our arrows?
  function segDist2(u, v, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((u - a[0]) * dx + (v - a[1]) * dy) / L));
    const x = a[0] + t * dx - u, y = a[1] + t * dy - v;
    return x * x + y * y;
  }
  function inTri(u, v, t) {
    const s = (a, b) => (b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0]);
    const d1 = s(t[0], t[1]), d2 = s(t[1], t[2]), d3 = s(t[2], t[0]);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  }
  // Is a board point (board units 0..800) under one of our arrows? Exact shape plus the dark rim.
  function covered(u, v) {
    for (const g of drawn) {
      const pad = g.w / 2 + 7;
      for (let i = 1; i < g.pts.length; i++) if (segDist2(u, v, g.pts[i - 1], g.pts[i]) < pad * pad) return true;
      const t = g.tri;
      if (inTri(u, v, t) || segDist2(u, v, t[0], t[1]) < 49 || segDist2(u, v, t[1], t[2]) < 49 || segDist2(u, v, t[2], t[0]) < 49) return true;
      if (g.chip && (u - g.tail[0]) ** 2 + (v - g.tail[1]) ** 2 < 18 * 18) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- reading the board
  function readNow(shot) {
    const k = shot.k, m = grid.size * 0.06;
    const { img, ox, oy } = pixels(shot.bmp, (grid.x - m) * k, (grid.y - m) * k, (grid.size + 2 * m) * k, (grid.size + 2 * m) * k);
    let g = { x: grid.x * k - ox, y: grid.y * k - oy, size: grid.size * k };
    // follow small moves of the board (a screenshare window being resized, a page scrolling)
    const sc = V.gridScore(img, g.x, g.y, g.size, 6);
    if (sc <= 0) {
      const r = V.refine(img, g);
      if (r.score > 0 && Math.abs(r.size - g.size) < g.size * 0.12) {
        g = r;
        grid = { x: (r.x + ox) / k, y: (r.y + oy) / k, size: r.size / k };
        placeBoard(); placePanel();
      } else return null;
    }
    const ex = drawn.length ? (X, Y) => covered(((X - g.x) / g.size) * 800, ((Y - g.y) / g.size) * 800) : null;
    return V.readCells(img, g, ex, model && model.wv != null ? { cut: (model.wv + model.bv) / 2 } : {});
  }
  const sigOf = (cells) => cells.map((q) => (q.occ ? q.color || '?' : '.')).join('');

  async function locate(shot) {
    const full = pixels(shot.bmp, 0, 0, shot.bmp.width, shot.bmp.height);
    const r = V.findBoard(full.img, { minFrac: 0.15 });
    if (!r) return false;
    grid = { x: r.x / shot.k, y: r.y / shot.k, size: r.size / shot.k };
    return true;
  }

  function startFrom(cells) {
    const start = V.isStart(cells);
    if (start) {
      flipped = start.flipped;
      ch = new Chess();
      model = V.learn(cells, ch, flipped, null);
      saveModel();
      lastMove = null;
      setStatus('New game · watching');
      return true;
    }
    const rec = V.recognize(cells, model || baseTpl, {});
    flipped = rec.flipped;
    const fen = `${rec.placement} ${rec.stm} ${V.castling(rec.placement)} - 0 1`;
    try { ch = new Chess(fen); } catch (_) {
      // a board that can't be legal (two kings missing, …): keep it, but ask for a fix
      try { ch = new Chess(fen, { skipValidation: true }); } catch (__) { ch = null; }
    }
    lastMove = null;
    if (!ch) { setStatus('Couldn’t read the pieces. Use ✎ Fix', 'warn'); return false; }
    setStatus(rec.confidence > 0.5 || model ? 'Watching' : 'Watching · check the pieces (✎ Fix)', rec.confidence > 0.5 || model ? null : 'warn');
    return true;
  }

  async function tick() {
    if (!on || paused || busy || editing) return;
    busy = true;
    try {
      const shot = await capture();
      if (!shot) return;
      if (!grid) {
        if (!(await locate(shot))) { setStatus('No chessboard found. Click ⌖ Board to pick it', 'warn'); return; }
        placeBoard(); placePanel();
      }
      const cells = readNow(shot);
      if (!cells) {
        if (++lost >= 4) {
          lost = 0;
          drawn = []; gEl.innerHTML = '';
          if (await locate(shot)) { placeBoard(); placePanel(); } else { grid = null; placeBoard(); setStatus('Lost the board. Click ⌖ Board', 'warn'); }
        }
        return;
      }
      lost = 0;
      const sig = sigOf(cells);
      // only act on a picture that stays the same for two scans (skips animations and drags)
      if (sig !== lastSig) { lastSig = sig; return; }
      if (sig === stableSig && ch) return;
      stableSig = sig;
      // `ch` can be a deliberately-illegal position (missing a king — recognition missed it, or
      // a manual edit left it that way) that scan.js keeps around with skipValidation rather than
      // giving up. Tracking moves against a broken base can never recover on its own, so instead
      // of limping along forever, treat it exactly like having no position at all: run full
      // recognition again. The learned model from this site usually gets it right the second
      // time, which is the self-healing "always fix the pieces" path rather than requiring the
      // user to open ✎ Fix by hand.
      const placement = ch && ch.fen().split(' ')[0];
      const brokenBase = ch && (!placement.includes('K') || !placement.includes('k'));
      if (!ch || brokenBase) { if (startFrom(cells)) analyse(); return; }
      if (V.isStart(cells) && ch.history().length + (ch.fen().split(' ')[5] | 0) > 2 && V.cost(ch, cells, flipped, model) > 0) {
        startFrom(cells); analyse(); return;
      }
      const tr = V.track(ch, cells, flipped, model);
      if (tr.moves && tr.moves.length && tr.cost <= 2) {
        for (const m of tr.moves) {
          try { ch.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] || 'q' }); } catch (_) {}
          lastMove = m;
        }
        unexplained = 0;
        setStatus('Watching');
        analyse();
      } else if (tr.cost > 0) {
        // something changed that no legal move explains: look again without our arrows in the way
        if (drawn.length) {
          const clean = await cleanCapture();
          const saved = drawn; drawn = [];
          const c2 = clean && readNow(clean);
          drawn = saved;
          if (c2) {
            const t2 = V.track(ch, c2, flipped, model);
            if (t2.moves && t2.moves.length && t2.cost <= 2) {
              for (const m of t2.moves) { try { ch.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] || 'q' }); } catch (_) {} lastMove = m; }
              unexplained = 0; stableSig = ''; lastSig = '';
              setStatus('Watching'); analyse(); return;
            }
          }
        }
        if (++unexplained >= 2) { unexplained = 0; const clean = await cleanCapture(); const saved = drawn; drawn = []; const c3 = clean && readNow(clean); drawn = saved; startFrom(c3 || cells); analyse(); }
      }
    } catch (e) {
      setStatus('Scan error: ' + (e && e.message ? e.message : e), 'warn');
    } finally {
      busy = false;
    }
  }

  // ---------------------------------------------------------------- engine
  function analyse() {
    if (!ch) return;
    const fen = ch.fen();
    if (fen === searchedFen) return render();
    searchedFen = fen;
    lines = {};
    reqId++;
    render();
    if (ch.isGameOver && ch.isGameOver()) { render(); return; }
    chrome.runtime.sendMessage({ type: 'analyze', reqId, fen, depth: settings.depth, multipv: 3 }).catch(() => {});
  }
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.job || msg.reqId !== reqId || !ch || msg.fen !== ch.fen()) return;
    if (msg.type === 'engine-info') {
      const old = lines[msg.multipv];
      if (old && msg.depth < old.depth) return;
      lines[msg.multipv] = { depth: msg.depth, cp: msg.cp, mate: msg.mate, pv: msg.pv };
      render();
    }
  });

  function evalText(l, stm) {
    if (!l) return '–';
    const s = stm === 'w' ? 1 : -1;
    if (l.mate != null) return (l.mate * s > 0 ? '' : '-') + 'M' + Math.abs(l.mate);
    const v = (l.cp * s) / 100;
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }
  function sanOf(fen, uci) {
    try { const c = new Chess(fen); return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }).san; } catch (_) { return uci; }
  }

  let coachCtx = null;
  function render() {
    if (!ch) { drawArrows([]); return; }
    const fen = ch.fen(), stm = ch.turn();
    rootEl.dataset.fen = fen;
    const l1 = lines[1];
    const showSide = showFor === 'auto' ? stm : showFor;
    const list = [];
    if (showSide === stm) for (let k = 1; k <= 3; k++) if (lines[k] && lines[k].pv && lines[k].pv[0]) list.push({ uci: lines[k].pv[0], rank: k });
    drawArrows(editing ? [] : list.slice(0, Math.max(1, settings.multipv)));
    const ev = $('.sfs-eval');
    ev.textContent = evalText(l1, stm);
    const white = l1 && ((l1.mate != null ? l1.mate : l1.cp) * (stm === 'w' ? 1 : -1) >= 0);
    ev.className = 'sfs-eval ' + (l1 ? (white ? 'w' : 'b') : '');
    $('.sfs-best').textContent = l1 && l1.pv ? (showSide === stm ? sanOf(fen, l1.pv[0]) : '') : ch.isCheckmate && ch.isCheckmate() ? 'Checkmate' : '';
    $('.sfs-depth').textContent = l1 ? 'depth ' + l1.depth : 'thinking…';
    let why = '';
    if (l1 && Explain && showSide === stm) { try { const e = Explain.explain(fen, lines, { openings: OPENINGS }); if (e) why = `<b>${e.title}</b> ${e.text}`; } catch (_) {} }
    if (showSide !== stm) why = `Waiting for ${stm === 'w' ? 'White' : 'Black'} to move.`;
    $('.sfs-why').innerHTML = why;
    const key = fen.split(' ').slice(0, 3).join(' ');
    const op = OPENINGS[key];
    $('.sfs-opening').textContent = op ? op[0] + ' · ' + op[1] : '';
    $('.sfs-side').textContent = showFor === 'auto' ? 'Side to move' : showFor === 'w' ? 'White only' : 'Black only';
    coachCtx = { fen, lines, source: 'scan', site: HOST, lastMove, opening: op ? op[1] : '' };
    postCoach();
  }

  // ---------------------------------------------------------------- coach (built-in AI)
  let coachFrame = null;
  function postCoach() {
    if (coachFrame && coachFrame.contentWindow && coachCtx) coachFrame.contentWindow.postMessage({ sfaCoach: 'context', ctx: JSON.parse(JSON.stringify(coachCtx)) }, '*');
  }
  function toggleCoach() {
    const box = $('.sfs-coach');
    box.hidden = !box.hidden;
    if (!box.hidden && !coachFrame) {
      coachFrame = document.createElement('iframe');
      coachFrame.src = chrome.runtime.getURL('ai.html');
      coachFrame.allow = 'language-model';
      coachFrame.addEventListener('load', postCoach);
      box.appendChild(coachFrame);
    }
    $('.sfs-coach-btn').classList.toggle('on', !box.hidden);
    fitPanel();
  }

  // ---------------------------------------------------------------- picking the board by hand
  function pickBoard() {
    return new Promise((resolve) => {
      const sel = $('.sfs-select'), box = $('.sfs-select-box');
      sel.hidden = false; boardEl.hidden = true; panel.style.visibility = 'hidden';
      let a = null;
      const done = (r) => { sel.hidden = true; panel.style.visibility = ''; sel.onpointerdown = sel.onpointermove = sel.onpointerup = null; removeEventListener('keydown', esc, true); resolve(r); };
      const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
      addEventListener('keydown', esc, true);
      sel.onpointerdown = (e) => { a = [e.clientX, e.clientY]; sel.setPointerCapture(e.pointerId); box.style.display = 'block'; };
      sel.onpointermove = (e) => {
        if (!a) return;
        const s = Math.max(Math.abs(e.clientX - a[0]), Math.abs(e.clientY - a[1]));
        const x = e.clientX < a[0] ? a[0] - s : a[0], y = e.clientY < a[1] ? a[1] - s : a[1];
        Object.assign(box.style, { left: x + 'px', top: y + 'px', width: s + 'px', height: s + 'px' });
      };
      sel.onpointerup = (e) => {
        if (!a) return done(null);
        const s = Math.max(Math.abs(e.clientX - a[0]), Math.abs(e.clientY - a[1]));
        const x = e.clientX < a[0] ? a[0] - s : a[0], y = e.clientY < a[1] ? a[1] - s : a[1];
        box.style.display = 'none';
        done(s > 60 ? { x, y, size: s } : null);
      };
    });
  }
  async function reselect() {
    paused = false;
    drawn = []; gEl.innerHTML = '';
    const r = await pickBoard();
    if (!r) { placeBoard(); return; }
    await sleep(120); // let the selection overlay leave the screen before the screenshot
    const shot = await capture();
    if (!shot) return;
    const k = shot.k, m = r.size * 0.15;
    const { img, ox, oy } = pixels(shot.bmp, (r.x - m) * k, (r.y - m) * k, (r.size + 2 * m) * k, (r.size + 2 * m) * k);
    const g = V.refine(img, { x: r.x * k - ox, y: r.y * k - oy, size: r.size * k });
    grid = g.score > 0 ? { x: (g.x + ox) / k, y: (g.y + oy) / k, size: g.size / k } : r;
    ch = null; lastSig = stableSig = ''; searchedFen = '';
    placeBoard(); placePanel();
    setStatus(g.score > 0 ? 'Board locked · reading…' : 'Board set (couldn’t snap to the grid)', g.score > 0 ? null : 'warn');
    tick();
  }

  // ---------------------------------------------------------------- fixing squares by hand
  const CYCLE = ['', 'P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'];
  function editOpen() {
    if (!ch) { try { ch = new Chess('8/8/8/8/8/8/8/8 w - - 0 1', { skipValidation: true }); } catch (_) { return; } }
    editing = true;
    render();
    editEl.hidden = false;
    let html = '';
    const pcs = globalThis.SFA_PIECES || {};
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const sq = V.sqOf(r, f, flipped), p = ch.get(sq);
      const img = p ? `<img src="${pcs[p.color + p.type]}" alt="">` : '';
      html += `<button data-sq="${sq}" style="left:${f * 12.5}%;top:${r * 12.5}%">${img}</button>`;
    }
    editEl.innerHTML = html + `<div class="sfs-edit-bar">Click a square to change its piece · <button data-a="editside">${ch.turn() === 'w' ? 'White' : 'Black'} to move</button> <button data-a="editdone">Done</button></div>`;
  }
  editEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.a === 'editdone') { editDone(); return; }
    if (b.dataset.a === 'editside') {
      const parts = ch.fen().split(' '); parts[1] = parts[1] === 'w' ? 'b' : 'w'; parts[3] = '-';
      try { ch = new Chess(parts.join(' '), { skipValidation: true }); } catch (_) {}
      b.textContent = (ch.turn() === 'w' ? 'White' : 'Black') + ' to move';
      return;
    }
    const sq = b.dataset.sq;
    if (!sq) return;
    const p = ch.get(sq), cur = p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '';
    const next = CYCLE[(CYCLE.indexOf(cur) + 1) % CYCLE.length];
    ch.remove(sq);
    if (next) ch.put({ type: next.toLowerCase(), color: next === next.toUpperCase() ? 'w' : 'b' }, sq);
    const pcs = globalThis.SFA_PIECES || {};
    b.innerHTML = next ? `<img src="${pcs[(next === next.toUpperCase() ? 'w' : 'b') + next.toLowerCase()]}" alt="">` : '';
  });
  function editDone() {
    editing = false;
    editEl.hidden = true;
    const parts = ch.fen().split(' ');
    parts[2] = V.castling(parts[0]);
    parts[3] = '-';
    try { ch = new Chess(parts.join(' ')); setStatus('Watching'); } catch (_) {
      try { ch = new Chess(parts.join(' '), { skipValidation: true }); } catch (__) {}
      setStatus('That position isn’t legal: check the kings', 'warn');
    }
    // learn from the corrected position, so this site reads better next time
    stableSig = '';
    capture().then((shot) => { if (shot && grid) { const cells = readNow(shot); if (cells) { model = V.learn(cells, ch, flipped, model); saveModel(); stableSig = sigOf(cells); } } });
    searchedFen = '';
    analyse();
  }

  // ---------------------------------------------------------------- panel buttons
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'reselect') reselect();
    else if (a === 'flip') {
      flipped = !flipped;
      if (ch) {
        // same picture, other orientation: rebuild by mirroring the placement
        const rows = ch.fen().split(' ')[0].split('/').reverse().map((r) => r.replace(/\d/g, (d) => '.'.repeat(+d)).split('').reverse().join('').replace(/\.+/g, (m) => m.length)).join('/');
        const parts = ch.fen().split(' ');
        parts[0] = rows; parts[2] = V.castling(rows); parts[3] = '-';
        try { ch = new Chess(parts.join(' ')); } catch (_) { try { ch = new Chess(parts.join(' '), { skipValidation: true }); } catch (__) {} }
        searchedFen = ''; analyse();
      }
    } else if (a === 'side') { showFor = showFor === 'auto' ? (flipped ? 'b' : 'w') : showFor === 'w' ? 'b' : 'auto'; render(); }
    else if (a === 'edit') editing ? editDone() : editOpen();
    else if (a === 'fen') { if (ch) navigator.clipboard.writeText(ch.fen()).then(() => flash(b, 'Copied!')).catch(() => flash(b, 'Copy failed')); }
    else if (a === 'pause') { paused = !paused; b.textContent = paused ? '▶' : '❚❚'; setStatus(paused ? 'Paused' : 'Watching'); }
    else if (a === 'coach') toggleCoach();
  });
  $('.sfs-x').addEventListener('click', () => api.toggle());
  function flash(b, t) { const o = b.innerHTML; b.textContent = t; setTimeout(() => (b.innerHTML = o), 1200); }

  // drag the panel by its header
  (() => {
    const head = $('.sfs-head');
    let d = null;
    head.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; d = [e.clientX - panel.offsetLeft, e.clientY - panel.offsetTop]; head.setPointerCapture(e.pointerId); });
    head.addEventListener('pointermove', (e) => { if (!d) return; panel.dataset.moved = '1'; panel.style.left = e.clientX - d[0] + 'px'; panel.style.top = e.clientY - d[1] + 'px'; });
    head.addEventListener('pointerup', () => (d = null));
  })();

  // the board moves when the page scrolls or resizes: find it again
  let reflow = 0;
  const lose = () => { clearTimeout(reflow); reflow = setTimeout(() => { if (grid && !editing) { lost = 4; } }, 250); };
  addEventListener('scroll', lose, true);
  addEventListener('resize', lose);

  // ---------------------------------------------------------------- lifecycle
  const api = {
    toggle() {
      on = !on;
      rootEl.hidden = !on;
      if (on) { setStatus('Watching'); timer = setInterval(tick, SCAN_MS); tick(); }
      else { clearInterval(timer); chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {}); }
    }
  };
  window.__sfaScan = api;

  (async () => {
    setStatus('Looking for a chessboard…', 'wait');
    try { const s = await chrome.storage.sync.get(['depth']); if (s.depth) settings.depth = s.depth; } catch (_) {}
    baseTpl = await buildTemplates();
    model = await loadModel();
    timer = setInterval(tick, SCAN_MS);
    tick();
  })();
})();
