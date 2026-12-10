/* Stockfish Arrow — shared move classification (site + extension).
   Chess.com-style labels: Brilliant, Great, Best, Excellent, Good, Book,
   Inaccuracy, Mistake, Miss, Blunder. Needs SFA_Chess (lib/chess.js);
   uses SFA_opening (lib/openings.js) when present. */
(function () {
  'use strict';

  const GRADES = {
    brilliant:  { label: 'Brilliant',  sym: '!!', color: '#1baca6', text: 'is brilliant' },
    great:      { label: 'Great',      sym: '!',  color: '#5c8bb0', text: 'is a great move' },
    best:       { label: 'Best',       sym: '★',  color: '#81b64c', text: 'is best' },
    excellent:  { label: 'Excellent',  sym: '👍', color: '#96bc4b', text: 'is excellent' },
    good:       { label: 'Good',       sym: '✓',  color: '#96af8b', text: 'is good' },
    book:       { label: 'Book',       sym: '📖', color: '#a88865', text: 'is a book move' },
    inaccuracy: { label: 'Inaccuracy', sym: '?!', color: '#f7c045', text: 'is an inaccuracy' },
    mistake:    { label: 'Mistake',    sym: '?',  color: '#ffa459', text: 'is a mistake' },
    miss:       { label: 'Miss',       sym: '✕',  color: '#ff7769', text: 'is a miss' },
    blunder:    { label: 'Blunder',    sym: '??', color: '#fa412d', text: 'is a blunder' }
  };
  const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const GOOD = new Set(['brilliant', 'great', 'best', 'excellent', 'good', 'book']);

  // White's winning chances (0..100) from a white-POV score.
  function winPct(cp, mate) {
    if (mate !== null && mate !== undefined) return mate > 0 ? 100 : 0;
    const c = Math.max(-1000, Math.min(1000, cp || 0));
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
  }
  const moveAcc = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

  // A real sacrifice: after the move, material the mover just put (or left) en prise
  // can be won by the opponent for less than it is worth.
  function isSacrifice(fenBefore, uci) {
    const Chess = globalThis.SFA_Chess;
    if (!Chess) return false;
    let g;
    try { g = new Chess(fenBefore); } catch (_) { return false; }
    const mover = g.turn(), opp = mover === 'w' ? 'b' : 'w';
    let mv;
    try { mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch (_) { return false; }
    if (!mv || mv.promotion) return false;
    if (g.isCheckmate()) return false;
    const gained = mv.captured ? VAL[mv.captured] : 0;
    // squares holding mover pieces worth >= 3 that are now attacked
    const board = g.board();
    for (const row of board) for (const sq of row) {
      if (!sq || sq.color !== mover || sq.type === 'p' || sq.type === 'k') continue;
      const v = VAL[sq.type];
      if (v - gained < 2) continue;
      const att = g.attackers(sq.square, opp);
      if (!att.length) continue;
      let cheapest = 99;
      for (const a of att) { const p = g.get(a); if (p) cheapest = Math.min(cheapest, VAL[p.type]); }
      const defended = g.attackers(sq.square, mover).length > 0;
      if (cheapest < v || !defended) {
        // ignore pieces that were already hanging before the move (not a new sacrifice) unless it is the moved piece
        if (sq.square !== mv.to) {
          let before;
          try { before = new Chess(fenBefore); } catch (_) { continue; }
          const was = before.attackers(sq.square, opp);
          if (was.length) continue;
        }
        return true;
      }
    }
    return false;
  }

  function legalCount(fen) {
    try { return new globalThis.SFA_Chess(fen).moves().length; } catch (_) { return 2; }
  }

  /* o = {
       fenBefore, fenAfter, uci, mover: 'w'|'b',
       before: { cp, mate, best, second: {cp, mate} | null },   // white POV
       after:  { cp, mate },                                     // white POV
       mates: bool, prevGrade, prevUci, ply
     } */
  function classify(o) {
    const sign = o.mover === 'w' ? 1 : -1;
    const toMover = (w) => (sign > 0 ? w : 100 - w);
    const wb = toMover(winPct(o.before.cp, o.before.mate));
    const wa = o.mates ? 100 : toMover(winPct(o.after.cp, o.after.mate));
    const loss = Math.max(0, wb - wa);
    const acc = moveAcc(loss);
    const res = (grade) => ({ grade, loss, acc, wb, wa });

    if (o.mates) return res('best');
    const isBest = !!o.before.best && o.uci === o.before.best;

    // opening theory
    if (globalThis.SFA_opening && o.fenAfter && (o.ply === undefined || o.ply <= 30) && loss < 6 && globalThis.SFA_opening(o.fenAfter)) return res('book');

    // a forced move is never interesting
    if (o.fenBefore && legalCount(o.fenBefore) === 1) return res('best');

    let grade;
    if (isBest) grade = 'best';
    else if (loss < 2) grade = 'excellent';
    else if (loss < 5) grade = 'good';
    else if (loss < 10) grade = 'inaccuracy';
    else if (loss < 20) grade = 'mistake';
    else grade = 'blunder';

    // Brilliant: a sound sacrifice that is the best (or nearly best) move,
    // in a position that was not already completely won.
    const mateFor = o.after.mate !== null && o.after.mate !== undefined && (o.after.mate > 0) === (sign > 0);
    if ((isBest || loss < 1.5) && wa >= 45 && (wb < 96 || mateFor) && o.fenBefore && isSacrifice(o.fenBefore, o.uci)) return res('brilliant');

    // Great: the only good move — every alternative is clearly worse —
    // and not a plain recapture.
    if (isBest && o.before.second && wb > 8 && wb < 97) {
      const w2 = toMover(winPct(o.before.second.cp, o.before.second.mate));
      const recapture = o.prevUci && o.prevUci.slice(2, 4) === o.uci.slice(2, 4);
      if (wb - w2 >= 12 && !recapture) return res('great');
    }

    // Miss: the opponent just erred (or you were clearly better) and this throws the chance away
    if ((grade === 'mistake' || grade === 'blunder') && wa >= 35 && (wb >= 70 || o.prevGrade === 'mistake' || o.prevGrade === 'blunder' || o.prevGrade === 'miss')) return res('miss');

    return res(grade);
  }

  // Lichess-style game accuracy: mean of a volatility-weighted mean and a harmonic mean.
  // wins: white win% for each position 0..n; accs: accuracy for each move 1..n (index i = move into position i)
  function gameAccuracy(wins, accs, color) {
    const n = wins.length - 1;
    if (n < 1) return null;
    const win = Math.max(2, Math.min(8, Math.floor(n / 10)));
    const weights = [];
    for (let i = 1; i <= n; i++) {
      const a = Math.max(0, Math.min(i - 1, n - win)), seg = wins.slice(a, a + win + 1);
      const m = seg.reduce((x, y) => x + y, 0) / seg.length;
      const sd = Math.sqrt(seg.reduce((x, y) => x + (y - m) * (y - m), 0) / seg.length);
      weights[i] = Math.max(0.5, Math.min(12, sd));
    }
    let ws = 0, wsum = 0, hs = 0, cnt = 0;
    for (let i = 1; i <= n; i++) {
      const moverWhite = i % 2 === 1;
      if ((color === 'w') !== moverWhite || accs[i] === undefined || accs[i] === null) continue;
      ws += accs[i] * weights[i]; wsum += weights[i];
      hs += 1 / Math.max(accs[i], 10); cnt++;
    }
    if (!cnt) return null;
    return Math.max(0, Math.min(100, (ws / wsum + cnt / hs) / 2));
  }

  // Crisp SVG badge for a grade (size in px). Drawn shapes, no emoji, so it looks the same everywhere.
  function iconSvg(k, size) {
    const g = GRADES[k];
    if (!g) return '';
    return `<svg class="sfa-gi" width="${size}" height="${size}" viewBox="0 0 20 20" aria-label="${g.label}">${iconInner(k, 10, 10, 10)}</svg>`;
  }
  // Same badge as SVG elements centred at (cx, cy) with radius r (for drawing on a board).
  function iconInner(k, cx, cy, r) {
    const g = GRADES[k];
    if (!g) return '';
    const s = r / 10, T = (x, y) => `${(cx + (x - 10) * s).toFixed(2)},${(cy + (y - 10) * s).toFixed(2)}`;
    let glyph = '';
    const txt = (t, fs, dx = 0) => `<text x="${(cx + dx * s).toFixed(2)}" y="${(cy + fs * s * 0.355).toFixed(2)}" text-anchor="middle" font-size="${(fs * s).toFixed(2)}" font-weight="900" fill="#fff" font-family="-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif" letter-spacing="${(-0.6 * s).toFixed(2)}">${t}</text>`;
    switch (k) {
      case 'best': {
        const pts = [];
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? 2.6 : 5.9; pts.push(T(10 + rr * Math.cos(a), 10.4 + rr * Math.sin(a))); }
        glyph = `<polygon points="${pts.join(' ')}" fill="#fff" stroke="#fff" stroke-width="${(0.9 * s).toFixed(2)}" stroke-linejoin="round"/>`;
        break;
      }
      case 'excellent':
        glyph = `<path d="M${T(5.2, 9)} L${T(7.4, 9)} L${T(7.4, 15)} L${T(5.2, 15)} Z M${T(8.4, 9.2)} L${T(10.6, 5.1)} Q${T(12.1, 4.6)} ${T(12, 6.2)} L${T(11.5, 8.4)} L${T(14.4, 8.4)} Q${T(15.4, 8.5)} ${T(15.1, 9.7)} L${T(14, 14.2)} Q${T(13.7, 15)} ${T(12.8, 15)} L${T(8.4, 15)} Z" fill="#fff"/>`;
        break;
      case 'good':
        glyph = `<polyline points="${T(5.4, 10.4)} ${T(8.6, 13.4)} ${T(14.6, 6.8)}" fill="none" stroke="#fff" stroke-width="${(2.5 * s).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`;
        break;
      case 'book':
        glyph = `<path d="M${T(4.8, 6)} Q${T(7.6, 5)} ${T(9.6, 6.4)} L${T(9.6, 14.6)} Q${T(7.6, 13.3)} ${T(4.8, 14.2)} Z M${T(15.2, 6)} Q${T(12.4, 5)} ${T(10.4, 6.4)} L${T(10.4, 14.6)} Q${T(12.4, 13.3)} ${T(15.2, 14.2)} Z" fill="#fff"/>`;
        break;
      case 'miss':
        glyph = `<path d="M${T(6.4, 6.4)} L${T(13.6, 13.6)} M${T(13.6, 6.4)} L${T(6.4, 13.6)}" stroke="#fff" stroke-width="${(2.6 * s).toFixed(2)}" stroke-linecap="round"/>`;
        break;
      case 'brilliant': glyph = txt('!!', 11.5); break;
      case 'great': glyph = txt('!', 13); break;
      case 'inaccuracy': glyph = txt('?!', 10.5); break;
      case 'mistake': glyph = txt('?', 13); break;
      case 'blunder': glyph = txt('??', 11); break;
    }
    return `<circle cx="${cx}" cy="${(cy + r * 0.12).toFixed(2)}" r="${r}" fill="rgba(0,0,0,.28)"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="${g.color}"/><circle cx="${cx}" cy="${cy}" r="${(r - 0.5 * s).toFixed(2)}" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="${(1 * s).toFixed(2)}"/>${glyph}`;
  }

  // Figurine SAN, like Chess.com's move list (♘f3, ♕xd8+).
  // Solid glyphs for both colours (they read better in light text on a dark panel, like Chess.com's figurine font).
  const SOLID = { K: '♚\uFE0E', Q: '♛\uFE0E', R: '♜\uFE0E', B: '♝\uFE0E', N: '♞\uFE0E' };
  const FIG = { w: SOLID, b: SOLID };
  function figurine(san, color) {
    if (!san) return '';
    const m = /^([KQRBN])/.exec(san);
    let s = m ? `<span class="sfa-fig">${FIG[color || 'w'][m[1]]}</span>` + san.slice(1) : san;
    s = s.replace(/=([QRBN])/, (_, p) => `=<span class="sfa-fig">${FIG[color || 'w'][p]}</span>`);
    return s;
  }

  globalThis.SFA_grade = { GRADES, ORDER, GOOD, winPct, moveAcc, classify, gameAccuracy, iconSvg, iconInner, figurine, isSacrifice };
})();
