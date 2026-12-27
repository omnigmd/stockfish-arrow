// Stockfish Arrow — board vision.
// Reads a chess position from pixels: a screenshot of any site, a Discord screenshare, a stream.
// Works on plain RGBA images ({data, width, height}), so the same code runs in the extension
// (tab screenshots) and on the website (shared-screen video frames).
//
//   findBoard(img)                 -> {x, y, size, score} | null   board anywhere in the image
//   refine(img, rect)              -> {x, y, size, score}           snap a rough rectangle to the grid
//   readCells(img, grid, exclude)  -> 64 cells (screen order, row 0 = top)
//   recognize(cells, templates)    -> {placement, flipped, stm, confidence}
//   track(chess, cells, flipped)   -> {moves, cost}                 which legal move(s) explain the change
//   templatesFrom(images)          -> silhouette templates from piece images
(function (root) {
  'use strict';

  const N = 24; // silhouette resolution

  // ---------------------------------------------------------------- pixels
  function px(img, x, y) {
    x = x | 0; y = y | 0;
    if (x < 0) x = 0; else if (x >= img.width) x = img.width - 1;
    if (y < 0) y = 0; else if (y >= img.height) y = img.height - 1;
    const i = (y * img.width + x) * 4, d = img.data;
    return [d[i], d[i + 1], d[i + 2]];
  }
  const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
  const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  function patch(img, x, y, r) {
    // mean colour of a small square patch
    let s0 = 0, s1 = 0, s2 = 0, n = 0;
    const step = Math.max(1, Math.round(r / 3));
    for (let j = -r; j <= r; j += step) for (let i = -r; i <= r; i += step) {
      const c = px(img, x + i, y + j); s0 += c[0]; s1 += c[1]; s2 += c[2]; n++;
    }
    return [s0 / n, s1 / n, s2 / n];
  }
  function median3(cols) {
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = cols.map((c) => c[k]).sort((a, b) => a - b);
      out[k] = v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    }
    return out;
  }
  function downscale(img, maxDim) {
    const f = Math.max(1, Math.ceil(Math.max(img.width, img.height) / maxDim));
    if (f === 1) return { img, f: 1 };
    const w = Math.floor(img.width / f), h = Math.floor(img.height / f);
    const out = new Uint8ClampedArray(w * h * 4), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const k = ((y * f + j) * img.width + (x * f + i)) * 4; r += d[k]; g += d[k + 1]; b += d[k + 2];
      }
      const o = (y * w + x) * 4, n = f * f; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
    return { img: { data: out, width: w, height: h }, f };
  }

  // ---------------------------------------------------------------- grid score
  // A chessboard: neighbouring squares differ, diagonal squares match, and the two
  // square colours are each fairly flat. Sampled near square corners, where pieces rarely reach.
  function gridScore(img, x, y, size, maxWrong = 10) {
    const c = size / 8, o = c * 0.14;
    const A = [], B = [];
    const cols = new Array(64);
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const x0 = x + f * c, y0 = y + r * c;
      const p = [px(img, x0 + o, y0 + o), px(img, x0 + c - o, y0 + o), px(img, x0 + o, y0 + c - o), px(img, x0 + c - o, y0 + c - o)];
      const m = median3(p);
      cols[r * 8 + f] = m;
      ((r + f) & 1 ? B : A).push(m);
    }
    const mA = median3(A), mB = median3(B);
    const sep = dist(mA, mB);
    if (sep < 18) return 0;
    let spread = 0, wrong = 0;
    for (let i = 0; i < 64; i++) {
      const own = ((i >> 3) + (i & 7)) & 1 ? mB : mA, other = own === mA ? mB : mA;
      const dOwn = dist(cols[i], own), dOther = dist(cols[i], other);
      spread += Math.min(dOwn, sep);
      if (dOther < dOwn) wrong++;
    }
    spread /= 64;
    if (wrong > maxWrong) return 0;
    return sep * (1 - spread / sep) * (1 - wrong / 32);
  }

  // One sample per square, near its top-left corner: cheap first pass for findBoard.
  function quickScore(img, x, y, size) {
    const c = size / 8, o = c * 0.16, W = img.width, d = img.data;
    let a0 = 0, a1 = 0, a2 = 0, b0 = 0, b1 = 0, b2 = 0;
    const v = new Float32Array(192);
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const i = (((y + r * c + o) | 0) * W + ((x + f * c + o) | 0)) * 4, k = (r * 8 + f) * 3;
      v[k] = d[i]; v[k + 1] = d[i + 1]; v[k + 2] = d[i + 2];
      if ((r + f) & 1) { b0 += d[i]; b1 += d[i + 1]; b2 += d[i + 2]; } else { a0 += d[i]; a1 += d[i + 1]; a2 += d[i + 2]; }
    }
    a0 /= 32; a1 /= 32; a2 /= 32; b0 /= 32; b1 /= 32; b2 /= 32;
    const sep = Math.sqrt((a0 - b0) ** 2 + (a1 - b1) ** 2 + (a2 - b2) ** 2);
    if (sep < 18) return 0;
    let dev = 0;
    for (let q = 0; q < 64; q++) {
      const k = q * 3, odd = ((q >> 3) + (q & 7)) & 1;
      dev += Math.min(sep, Math.sqrt((v[k] - (odd ? b0 : a0)) ** 2 + (v[k + 1] - (odd ? b1 : a1)) ** 2 + (v[k + 2] - (odd ? b2 : a2)) ** 2));
    }
    return sep - dev / 64 * 1.5;
  }

  // Edge alignment: strong colour steps exactly on the 9 grid lines in each direction.
  function edgeScore(img, x, y, size) {
    const c = size / 8, d = Math.max(1, Math.min(2, c * 0.02));
    let s = 0, n = 0;
    for (let k = 1; k < 8; k++) {
      for (let t = 0; t < 8; t++) {
        for (const u of [0.25, 0.75]) {
          // vertical line k at row t
          const vx = x + k * c, vy = y + (t + u) * c;
          s += dist(px(img, vx - d, vy), px(img, vx + d, vy));
          // horizontal line k at column t
          const hx = x + (t + u) * c, hy = y + k * c;
          s += dist(px(img, hx, hy - d), px(img, hx, hy + d));
          n += 2;
        }
      }
    }
    return s / n;
  }

  function findBoard(img, opts = {}) {
    // coarse search on a small copy, then refine at full size
    const { img: s, f } = downscale(img, opts.maxDim || 220);
    const minS = Math.max(40, Math.round(Math.min(s.width, s.height) * (opts.minFrac || 0.18)));
    const maxS = Math.min(s.width, s.height);
    const top = [];
    for (let size = maxS; size >= minS; size -= Math.max(2, Math.round(size * 0.025))) {
      const st = Math.max(2, Math.round(size / 36));
      for (let y = 0; y + size <= s.height; y += st) for (let x = 0; x + size <= s.width; x += st) {
        const sc = quickScore(s, x, y, size);
        if (sc <= 0) continue;
        if (top.length < 24 || sc > top[top.length - 1].score) {
          top.push({ x, y, size, score: sc }); top.sort((a, b) => b.score - a.score); if (top.length > 24) top.pop();
        }
      }
    }
    let best = null;
    for (const t of top) {
      const sc = gridScore(s, t.x, t.y, t.size);
      if (sc > 0 && (!best || sc > best.score * 1.02 || (sc > best.score * 0.96 && t.size > best.size))) best = { ...t, score: sc };
    }
    if (!best || best.score < 14) return null;
    const r = refine(img, { x: best.x * f, y: best.y * f, size: best.size * f });
    return r.score > 0 ? r : null;
  }

  // Snap a rough rectangle onto the real grid. The 7 inner lines in each direction are evenly
  // spaced colour steps, so we search spacing + offset on 1-D edge profiles (fast, sub-pixel).
  function refine(img, rect) {
    const size0 = rect.size ?? Math.min(rect.w, rect.h);
    let c0 = size0 / 8;
    const prof = (axis) => {
      // edge strength along x (vertical lines) or y (horizontal lines), summed across the board
      const lo = Math.max(1, Math.floor((axis ? rect.y : rect.x) - c0 * 1.2)), hi = Math.min((axis ? img.height : img.width) - 2, Math.ceil((axis ? rect.y : rect.x) + size0 + c0 * 1.2));
      const a0 = axis ? rect.x : rect.y;
      const E = new Float32Array(hi + 2);
      const st = Math.max(1, Math.round(c0 / 10));
      for (let t = lo; t <= hi; t++) {
        let e = 0;
        for (let u = a0 + c0 * 0.1; u < a0 + size0 - c0 * 0.1; u += st) {
          e += axis ? dist(px(img, u, t - 1), px(img, u, t + 1)) : dist(px(img, t - 1, u), px(img, t + 1, u));
        }
        E[t] = e;
      }
      return { E, lo, hi };
    };
    const at = (P, v) => { const i = Math.floor(v), f = v - i; if (i < P.lo || i + 1 > P.hi) return 0; return P.E[i] * (1 - f) + P.E[i + 1] * f; };
    const PX = prof(0), PY = prof(1);
    let best = null;
    for (let c = c0 * 0.9; c <= c0 * 1.1; c += 0.25) {
      let bx = -1, bxv = 0, by = -1, byv = 0;
      for (let x0 = rect.x - c * 0.6; x0 <= rect.x + c * 0.6; x0 += 0.5) {
        let v = 0; for (let k = 1; k < 8; k++) v += at(PX, x0 + k * c);
        if (v > bxv) { bxv = v; bx = x0; }
      }
      for (let y0 = rect.y - c * 0.6; y0 <= rect.y + c * 0.6; y0 += 0.5) {
        let v = 0; for (let k = 1; k < 8; k++) v += at(PY, y0 + k * c);
        if (v > byv) { byv = v; by = y0; }
      }
      if (!best || bxv + byv > best.v) best = { v: bxv + byv, x: bx, y: by, c };
    }
    if (!best) return { x: rect.x, y: rect.y, size: size0, score: 0 };
    // the line search can't tell a one-square shift apart: let the checkerboard test decide
    let out = null;
    for (const dx of [0, -1, 1]) for (const dy of [0, -1, 1]) {
      const x = best.x + dx * best.c, y = best.y + dy * best.c, size = best.c * 8;
      if (x < -2 || y < -2 || x + size > img.width + 2 || y + size > img.height + 2) continue;
      const sc = gridScore(img, x, y, size, 4);
      if (sc > 0 && (!out || sc > out.score * 1.05)) out = { x, y, size, score: sc };
    }
    if (!out) out = { x: best.x, y: best.y, size: best.c * 8, score: 0 };
    out.x = Math.round(out.x * 2) / 2; out.y = Math.round(out.y * 2) / 2; out.size = Math.round(out.size * 2) / 2;
    return out;
  }

  // ---------------------------------------------------------------- cells
  // exclude(x, y) -> true for pixels covered by our own overlay (arrows), so they are ignored.
  function readCells(img, grid, exclude, opts = {}) {
    const c = grid.size / 8;
    const cells = [];
    const bgs = [];
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const x0 = grid.x + f * c, y0 = grid.y + r * c, o = c * 0.1, pr = Math.max(1, Math.round(c * 0.05));
      const corners = [patch(img, x0 + o, y0 + o, pr), patch(img, x0 + c - o, y0 + o, pr), patch(img, x0 + o, y0 + c - o, pr), patch(img, x0 + c - o, y0 + c - o, pr)];
      // the most self-consistent 3 of 4 corners (one may hold a coordinate label)
      let bestTri = null, bestErr = 1e9;
      for (let skip = 0; skip < 4; skip++) {
        const t = corners.filter((_, i) => i !== skip);
        const m = median3(t), err = t.reduce((a, q) => a + dist(q, m), 0);
        if (err < bestErr) { bestErr = err; bestTri = m; }
      }
      bgs.push(bestTri);
      cells.push({ r, f, bg: bestTri });
    }
    // expected light/dark colours, to spot highlighted (last-move) squares
    const light = median3(bgs.filter((_, i) => !(((i >> 3) + (i & 7)) & 1)));
    const dark = median3(bgs.filter((_, i) => ((i >> 3) + (i & 7)) & 1));
    const sep = dist(light, dark);
    const T = Math.max(34, Math.min(70, sep * 0.55));

    for (const cell of cells) {
      const x0 = grid.x + cell.f * c, y0 = grid.y + cell.r * c;
      const inset = c * 0.07, span = c - 2 * inset;
      const S = 32; // samples per side
      const mask = new Uint8Array(S * S); // 1 = piece, 2 = ignored
      const lumA = new Float32Array(S * S);
      let fg = 0, used = 0, centre = 0, centreUsed = 0;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const X = x0 + inset + (i + 0.5) * span / S, Y = y0 + inset + (j + 0.5) * span / S;
        if (exclude && exclude(X, Y)) { mask[j * S + i] = 2; continue; }
        const col = px(img, X, Y);
        lumA[j * S + i] = lum(col);
        const on = dist(col, cell.bg) > T;
        const inC = i >= S * 0.22 && i < S * 0.78 && j >= S * 0.2 && j < S * 0.85;
        used++; if (inC) centreUsed++;
        if (on) { mask[j * S + i] = 1; fg++; if (inC) centre++; }
      }
      cell.fill = used ? fg / used : 0;
      cell.unsure = used < S * S * 0.7; // partly under our own arrows: colour can't be trusted
      cell.centre = centreUsed ? centre / centreUsed : 0;
      cell.occ = centreUsed < 30 ? cell.fill > 0.12 : cell.centre > 0.16 && cell.fill > 0.07;
      cell.hi = dist(cell.bg, ((cell.r + cell.f) & 1) ? dark : light) > Math.max(22, sep * 0.3);
      // piece colour: how much of the piece (outline and filled inside) is light
      const lums = [];
      if (cell.occ) {
        const inside = fillMask(mask, S);
        for (let k = 0; k < S * S; k++) if (inside[k] && mask[k] !== 2) lums.push(lumA[k]);
      }
      if (lums.length) {
        lums.sort((a, b) => a - b);
        cell.light = lums.filter((v) => v > 150).length / lums.length;
        cell.dark = lums.filter((v) => v < 90).length / lums.length;
        cell.mid = lums[lums.length >> 1];
      } else { cell.light = cell.dark = 0; cell.mid = 0; }
      if (cell.occ) cell.sil = silhouette(mask, S);
    }
    // split piece colours into two groups (1-D 2-means on "lightness")
    const occ = cells.filter((q) => q.occ);
    const val = (q) => q.light - q.dark + q.mid / 255;
    for (const q of occ) q.val = val(q);
    if (occ.length) {
      let lo = Math.min(...occ.map(val)), hi = Math.max(...occ.map(val));
      if (hi - lo < 0.35) { const m = (hi + lo) / 2; lo = m - 0.5; hi = m + 0.5; } // one colour only: use absolute scale
      for (let it = 0; it < 12; it++) {
        const A = [], B = [];
        for (const q of occ) (Math.abs(val(q) - lo) < Math.abs(val(q) - hi) ? A : B).push(val(q));
        if (A.length) lo = A.reduce((a, b) => a + b, 0) / A.length;
        if (B.length) hi = B.reduce((a, b) => a + b, 0) / B.length;
      }
      const cut = opts.cut != null ? opts.cut : hi - lo < 0.35 ? 0.75 : (lo + hi) / 2;
      for (const q of occ) q.color = val(q) > cut ? 'w' : 'b';
    }
    return cells;
  }

  // Fill holes (outlined pieces on a same-coloured square) and normalise to an N×N silhouette.
  function fillMask(mask, S) {
    // close small gaps in the outline (dilate by one sample) before filling
    const m = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let on = 0;
      for (let j = -1; j <= 1 && !on; j++) for (let i = -1; i <= 1; i++) {
        const X = x + i, Y = y + j;
        if (X >= 0 && Y >= 0 && X < S && Y < S && mask[Y * S + X] === 1) { on = 1; break; }
      }
      m[y * S + x] = on;
    }
    const seen = new Uint8Array(S * S), q = [];
    for (let i = 0; i < S; i++) for (const k of [i, (S - 1) * S + i, i * S, i * S + S - 1]) if (!m[k] && !seen[k]) { seen[k] = 1; q.push(k); }
    while (q.length) {
      const k = q.pop(), x = k % S, y = (k / S) | 0;
      if (x > 0 && !m[k - 1] && !seen[k - 1]) { seen[k - 1] = 1; q.push(k - 1); }
      if (x < S - 1 && !m[k + 1] && !seen[k + 1]) { seen[k + 1] = 1; q.push(k + 1); }
      if (y > 0 && !m[k - S] && !seen[k - S]) { seen[k - S] = 1; q.push(k - S); }
      if (y < S - 1 && !m[k + S] && !seen[k + S]) { seen[k + S] = 1; q.push(k + S); }
    }
    for (let i = 0; i < m.length; i++) m[i] = seen[i] ? 0 : 1;
    return m;
  }
  function silhouette(mask, S) {
    const m = new Uint8Array(S * S);
    for (let i = 0; i < m.length; i++) m[i] = mask[i] === 1 ? 1 : 0;
    // flood the background from the border; anything not reached is inside the piece
    const seen = new Uint8Array(S * S), q = [];
    for (let i = 0; i < S; i++) for (const k of [i, (S - 1) * S + i, i * S, i * S + S - 1]) if (!m[k] && !seen[k]) { seen[k] = 1; q.push(k); }
    while (q.length) {
      const k = q.pop(), x = k % S, y = (k / S) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const nk = ny * S + nx;
        if (!m[nk] && !seen[nk]) { seen[nk] = 1; q.push(nk); }
      }
    }
    let x0 = S, y0 = S, x1 = -1, y1 = -1;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x;
      if (!seen[k]) { m[k] = 1; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return null;
    return normSil((x, y) => m[y * S + x], x0, y0, x1, y1, S);
  }
  function normSil(get, x0, y0, x1, y1, S) {
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, side = Math.max(bw, bh);
    const out = new Float32Array(N * N);
    const ox = x0 - (side - bw) / 2, oy = y0 - (side - bh); // bottom-aligned, centred
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = Math.floor(ox + (i + 0.5) * side / N), y = Math.floor(oy + (j + 0.5) * side / N);
      out[j * N + i] = x >= x0 && x <= x1 && y >= y0 && y <= y1 ? get(x, y) : 0;
    }
    // How much the silhouette narrows from base to crown: a rook stays blocky (little taper,
    // flat crenellated top), a bishop tapers sharply to a point/ball. This is a much stronger
    // rook-vs-bishop signal than raw overlap, which both can satisfy almost equally at this
    // resolution.
    const band = Math.max(1, Math.floor(N / 3));
    let topW = 0, botW = 0;
    for (let j = 0; j < band; j++) { let r = 0; for (let i = 0; i < N; i++) r += out[j * N + i]; topW += r; }
    for (let j = N - band; j < N; j++) { let r = 0; for (let i = 0; i < N; i++) r += out[j * N + i]; botW += r; }
    const taper = botW > 0.5 ? Math.min(1, topW / botW) : 0;
    return { v: out, w: bw / S, h: bh / S, taper };
  }

  // Templates from piece images (anything drawable): {K:[sil..], Q:[..], ...}
  function templatesFrom(entries) {
    const t = { K: [], Q: [], R: [], B: [], N: [], P: [] };
    for (const e of entries) {
      const S = 32, d = e.data; // e: {type:'K', data: RGBA of an S×S render of the piece on transparent}
      let x0 = S, y0 = S, x1 = -1, y1 = -1;
      const a = (x, y) => (d[(y * S + x) * 4 + 3] > 110 ? 1 : 0);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (a(x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) continue;
      // the templates are drawn at the same 86% inset scale the cells are read at
      t[e.type].push(normSil(a, x0, y0, x1, y1, S));
    }
    return t;
  }
  function silSim(a, b) {
    let inter = 0, uni = 0;
    for (let i = 0; i < a.v.length; i++) { const x = a.v[i], y = b.v[i]; inter += Math.min(x, y); uni += Math.max(x, y); }
    const iou = uni ? inter / uni : 0;
    const shape = 1 - Math.min(1, Math.abs(a.h - b.h) * 1.6 + Math.abs(a.w / a.h - b.w / b.h) * 0.8);
    const taper = 1 - Math.min(1, Math.abs((a.taper || 0) - (b.taper || 0)) * 1.3);
    return iou * 0.6 + shape * 0.2 + taper * 0.2;
  }
  function typeScores(cell, templates) {
    const out = {};
    for (const k of 'KQRBNP') {
      let best = 0;
      for (const t of templates[k] || []) best = Math.max(best, silSim(cell.sil, t));
      out[k] = best;
    }
    return out;
  }

  // Which colour is this piece, given its type? Uses the learned per-type colour signature.
  function colorFor(q, t, model) {
    const cv = model && model.cv;
    if (cv && cv[t + 'w'] != null && cv[t + 'b'] != null) return Math.abs(q.val - cv[t + 'w']) <= Math.abs(q.val - cv[t + 'b']) ? 'w' : 'b';
    return q.color;
  }

  // ---------------------------------------------------------------- recognition
  const FILES = 'abcdefgh';
  function sqOf(r, f, flipped) { return flipped ? FILES[7 - f] + (r + 1) : FILES[f] + (8 - r); }

  function isStart(cells) {
    for (const q of cells) {
      const shouldOcc = q.r <= 1 || q.r >= 6;
      if (q.occ !== shouldOcc) return false;
    }
    const top = cells.filter((q) => q.r <= 1), bot = cells.filter((q) => q.r >= 6);
    const topW = top.filter((q) => q.color === 'w').length, botW = bot.filter((q) => q.color === 'w').length;
    if (!((topW >= 14 && botW <= 2) || (botW >= 14 && topW <= 2))) return false;
    return { flipped: topW > botW };
  }

  function recognize(cells, templates, hint = {}) {
    const start = isStart(cells);
    if (start) {
      return { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', flipped: start.flipped, stm: 'w', confidence: 1, start: true };
    }
    const occ = cells.filter((q) => q.occ && q.sil);
    for (const q of occ) q.scores = typeScores(q, templates);
    // orientation: white pawns/king tend to sit lower on the screen when White is at the bottom
    let flipped = hint.flipped;
    if (flipped == null) {
      const w = occ.filter((q) => q.color === 'w'), b = occ.filter((q) => q.color === 'b');
      const avg = (a) => (a.length ? a.reduce((s, q) => s + q.r, 0) / a.length : 3.5);
      flipped = avg(w) < avg(b);
    }
    // with a learned model, re-decide each piece's colour from its most likely type
    if (templates.cv) for (const q of occ) {
      const t = Object.entries(q.scores).sort((a, b) => b[1] - a[1])[0][0];
      q.color = colorFor(q, t, templates);
    }
    // assign types with simple constraints; then, if the result is impossible (two black queens
    // and no white one, nine pawns, no king...), flip the piece whose colour was the closest call
    function assignAll() {
    const assign = new Map();
    for (const col of ['w', 'b']) {
      const mine = occ.filter((q) => q.color === col);
      // exactly one king: the best king-shaped piece
      let king = null;
      for (const q of mine) if (!king || q.scores.K - Math.max(q.scores.Q, q.scores.B) > king.scores.K - Math.max(king.scores.Q, king.scores.B)) king = q;
      for (const q of mine) {
        if (q === king) { assign.set(q, 'K'); continue; }
        const rankFromWhite = flipped ? q.r + 1 : 8 - q.r;
        const order = Object.entries(q.scores).filter(([k]) => k !== 'K').sort((a, b) => b[1] - a[1]);
        let t = order[0][0];
        if (t === 'P' && (rankFromWhite === 1 || rankFromWhite === 8)) t = order[1][0];
        assign.set(q, t);
      }
    }
    return assign;
    }
    function badness(assign) {
      const n = { w: {}, b: {} };
      for (const [q, t] of assign) n[q.color][t] = (n[q.color][t] || 0) + 1;
      let bad = 0;
      for (const c of ['w', 'b']) {
        const o = n[c === 'w' ? 'b' : 'w'], m = n[c], tot = Object.values(m).reduce((a, b) => a + b, 0);
        if (!m.K) bad += 5;
        bad += Math.max(0, (m.P || 0) - 8) * 3 + Math.max(0, tot - 16) * 3;
        // extra minor/major pieces are only possible by promotion: suspicious when the other side is missing one
        for (const [t, max] of [['Q', 1], ['R', 2], ['B', 2], ['N', 2]]) {
          const extra = (m[t] || 0) - max;
          if (extra > 0) bad += extra * ((o[t] || 0) < max ? 2 : 0.6);
        }
      }
      return bad;
    }
    let assign = assignAll();
    {
      const ws = occ.filter((q) => q.color === 'w').map((q) => q.val), bs = occ.filter((q) => q.color === 'b').map((q) => q.val);
      const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
      const mid = ws.length && bs.length ? (mean(ws) + mean(bs)) / 2 : 0.5, spread = Math.abs(mean(ws) - mean(bs)) || 1;
      for (let round = 0; round < 3; round++) {
        const cur = badness(assign);
        if (cur <= 0) break;
        // only pieces whose colour was a close call are allowed to flip
        const cands = occ.filter((q) => q.val != null && Math.abs(q.val - mid) < spread * 0.45).sort((a, b) => Math.abs(a.val - mid) - Math.abs(b.val - mid)).slice(0, 8);
        let best = null, bestBad = cur;
        for (const q of cands) {
          q.color = q.color === 'w' ? 'b' : 'w';
          const a = assignAll(), b = badness(a);
          if (b < bestBad - 0.5) { bestBad = b; best = { q, a }; }
          q.color = q.color === 'w' ? 'b' : 'w';
        }
        if (!best) break;
        best.q.color = best.q.color === 'w' ? 'b' : 'w';
        assign = best.a;
      }
    }
    // Second repair pass, for type rather than colour: a lookalike pair (rook/bishop is the
    // classic one at this resolution) can both score highest for the wrong piece, which shows
    // up as an impossible count (three bishops and one rook, say) rather than a flagged colour.
    // Re-try the swap that badness() already knows how to score, but only among pieces whose
    // top two type scores were genuinely close - a confident read is never overridden.
    for (let round = 0; round < 3; round++) {
      const cur = badness(assign);
      if (cur <= 0) break;
      const cands = [];
      for (const [q, t] of assign) {
        if (t === 'K') continue;
        const entries = Object.entries(q.scores).filter(([k]) => k !== 'K' && k !== t).sort((a, b) => b[1] - a[1]);
        if (!entries.length) continue;
        cands.push({ q, t, alt: entries[0][0], margin: Math.abs(q.scores[t] - entries[0][1]) });
      }
      cands.sort((a, b) => a.margin - b.margin);
      let best = null, bestBad = cur;
      for (const c of cands.slice(0, 10)) {
        assign.set(c.q, c.alt);
        const b = badness(assign);
        if (b < bestBad - 0.5) { bestBad = b; best = c; }
        assign.set(c.q, c.t);
      }
      if (!best) break;
      assign.set(best.q, best.alt);
    }
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    let conf = 0;
    for (const [q, t] of assign) {
      const sq = sqOf(q.r, q.f, flipped);
      const file = FILES.indexOf(sq[0]), rank = +sq[1];
      board[8 - rank][file] = q.color === 'w' ? t : t.toLowerCase();
      const sc = Object.values(q.scores).sort((a, b) => b - a);
      conf += Math.min(1, (sc[0] - sc[1]) * 6);
    }
    conf = occ.length ? conf / occ.length : 0;
    const placement = board.map((row) => {
      let s = '', e = 0;
      for (const p of row) { if (!p) e++; else { if (e) s += e; e = 0; s += p; } }
      return s + (e ? e : '');
    }).join('/');
    // side to move: the piece on a highlighted square just moved
    let stm = hint.stm || null;
    const moved = cells.filter((q) => q.hi && q.occ);
    if (!stm && moved.length === 1) stm = moved[0].color === 'w' ? 'b' : 'w';
    if (!stm) stm = flipped ? 'b' : 'w';
    return { placement, flipped, stm, confidence: conf };
  }

  function castling(placement) {
    const rows = placement.split('/').map((r) => r.replace(/\d/g, (d) => '.'.repeat(+d)));
    const at = (sq) => rows[8 - +sq[1]][FILES.indexOf(sq[0])];
    let s = '';
    if (at('e1') === 'K') { if (at('h1') === 'R') s += 'K'; if (at('a1') === 'R') s += 'Q'; }
    if (at('e8') === 'k') { if (at('h8') === 'r') s += 'k'; if (at('a8') === 'r') s += 'q'; }
    return s || '-';
  }

  // ---------------------------------------------------------------- move tracking
  // Cost of a board (chess.js instance) against what the screen shows.
  function cost(ch, cells, flipped, model) {
    let c = 0;
    for (const q of cells) {
      const p = ch.get(sqOf(q.r, q.f, flipped));
      if (!!p !== !!q.occ) c += 1;
      else if (p && q.color && !q.unsure && p.color !== colorFor(q, p.type.toUpperCase(), model)) c += 0.75;
    }
    return c;
  }
  // Find the move (or two moves, if a scan was missed) that best explains the new picture.
  // `ch` is sometimes an illegal position on purpose (scan.js keeps one around, via
  // skipValidation, rather than giving up outright when recognition misses a king — see
  // startFrom/editDone there). Every reconstruction below has to tolerate that: the strict
  // constructor throws on an illegal FEN even when it's just re-parsing ch's own current
  // position, which used to crash every single tick once that state was reached. Using
  // skipValidation here — and catching defensively on top of that — means a bad base position
  // just produces a worse (or no) candidate move, never an exception that kills the whole scan.
  function safeFrom(C, fen) {
    try { return new C(fen, { skipValidation: true }); } catch (_) { return null; }
  }
  function track(ch, cells, flipped, model) {
    const base = cost(ch, cells, flipped, model);
    if (base === 0) return { moves: [], cost: 0 };
    let best = { moves: null, cost: base };
    const fen = ch.fen();
    const C = ch.constructor;
    let baseMoves = [];
    try { baseMoves = ch.moves({ verbose: true }); } catch (_) {}
    for (const m of baseMoves) {
      const a = safeFrom(C, fen);
      if (!a) continue;
      try { a.move({ from: m.from, to: m.to, promotion: 'q' }); } catch (_) { continue; }
      const ca = cost(a, cells, flipped, model);
      if (ca < best.cost - 0.01) best = { moves: [m.from + m.to + (m.promotion ? 'q' : '')], cost: ca };
      if (ca > 0 && base >= 2) {
        const fa = a.fen();
        let aMoves = [];
        try { aMoves = a.moves({ verbose: true }); } catch (_) {}
        for (const m2 of aMoves) {
          const b = safeFrom(C, fa);
          if (!b) continue;
          try { b.move({ from: m2.from, to: m2.to, promotion: 'q' }); } catch (_) { continue; }
          const cb = cost(b, cells, flipped, model);
          if (cb < best.cost - 0.51) best = { moves: [m.from + m.to + (m.promotion ? 'q' : ''), m2.from + m2.to + (m2.promotion ? 'q' : '')], cost: cb };
        }
      }
    }
    return best.moves ? best : { moves: null, cost: base };
  }

  // Learn this site's pieces from a position we know (the starting position, or a tracked game):
  // silhouettes per piece type, and where the white/black colour cut lies.
  function learn(cells, ch, flipped, prev) {
    const out = prev ? { K: [...prev.K], Q: [...prev.Q], R: [...prev.R], B: [...prev.B], N: [...prev.N], P: [...prev.P], wv: prev.wv, bv: prev.bv } : { K: [], Q: [], R: [], B: [], N: [], P: [] };
    const wv = [], bv = [], cvs = {};
    for (const q of cells) {
      const p = ch.get(sqOf(q.r, q.f, flipped));
      if (!p || !q.occ || !q.sil) continue;
      const t = p.type.toUpperCase();
      if (out[t].length < 8) out[t].push(q.sil);
      (p.color === 'w' ? wv : bv).push(q.val);
      (cvs[t + p.color] = cvs[t + p.color] || []).push(q.val);
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    if (wv.length && bv.length) { out.wv = avg(wv); out.bv = avg(bv); }
    out.cv = Object.assign({}, prev && prev.cv);
    for (const k in cvs) out.cv[k] = avg(cvs[k]);
    return out;
  }

  root.SFAVision = { findBoard, refine, gridScore, edgeScore, readCells, recognize, templatesFrom, learn, colorFor, track, cost, castling, sqOf, isStart };
})(typeof globalThis !== 'undefined' ? globalThis : this);
