// Stockfish Arrow — tactical pattern recognition.
// Given a position and a candidate move (usually the engine's best move), works out which classic
// tactical motif, if any, that move relies on: a fork, a pin, a skewer, a discovered check, or simply
// winning a piece that was left undefended. Pure geometry + chess.js attack maps, no engine calls.
(() => {
  'use strict';
  const Chess = globalThis.SFA_Chess;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const LABEL = { hangingPiece: 'Free piece', fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredCheck: 'Discovered check', discoveredAttack: 'Discovered attack' };
  const ICON = { hangingPiece: '🎁', fork: '🔱', pin: '📌', skewer: '🗡️', discoveredCheck: '💥', discoveredAttack: '👁️' };

  function flat(board) {
    const out = [];
    for (const row of board) for (const c of row) if (c) out.push(c);
    return out;
  }
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const fileOf = (sq) => sq.charCodeAt(0) - 97, rankOf = (sq) => +sq[1] - 1;
  const sqOf = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8) ? 'abcdefgh'[f] + (r + 1) : null;

  // walk a ray from `sq` in direction [df,dr] on the given board map, returning the first two
  // occupied squares found (front/back), skipping empties — used for pin/skewer detection.
  function rayPieces(map, sq, df, dr) {
    let f = fileOf(sq), r = rankOf(sq);
    const hit = [];
    for (let i = 0; i < 8 && hit.length < 2; i++) {
      f += df; r += dr;
      const s = sqOf(f, r);
      if (!s) break;
      if (map[s]) hit.push({ sq: s, p: map[s] });
    }
    return hit;
  }

  function detect(fen, uci) {
    if (!Chess || !uci || uci.length < 4) return [];
    let g;
    try { g = new Chess(fen); } catch (_) { return []; }
    const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci.length > 4 ? uci[4] : undefined;
    let mv;
    try { mv = g.move({ from, to, promotion: promo }); } catch (_) { mv = null; }
    if (!mv) return [];
    const tags = new Set();
    const mover = mv.color, opp = mover === 'w' ? 'b' : 'w';
    const moved = g.get(to);
    if (!moved) return [];

    // ---- a clean capture: we took a piece the opponent can't take back
    if (mv.captured && !g.isAttacked(to, opp)) tags.add('hangingPiece');

    // ---- fork: the piece that just moved now attacks two-or-more enemy pieces, where at least
    // two of them are either the king, undefended, or worth as much as (or more than) the attacker
    const board = g.board();
    const enemyPieces = flat(board).filter((p) => p.color === opp);
    let forkTargets = 0;
    for (const ep of enemyPieces) {
      if (!g.attackers(ep.square, mover).includes(to)) continue;
      const isKing = ep.type === 'k';
      const undefended = !g.isAttacked(ep.square, opp); // no piece of its own side guards it
      const worthwhile = isKing || VAL[ep.type] >= VAL[moved.type] || undefended;
      if (worthwhile) forkTargets++;
    }
    if (forkTargets >= 2) tags.add('fork');

    // ---- pin / skewer: the moved piece is a slider that now has an enemy piece in front of
    // another enemy piece along a rank, file or diagonal
    if (moved.type === 'b' || moved.type === 'r' || moved.type === 'q') {
      const dirs = moved.type === 'b' ? DIAG : moved.type === 'r' ? ORTH : [...DIAG, ...ORTH];
      const map = {};
      for (const p of flat(board)) map[p.square] = p;
      for (const [df, dr] of dirs) {
        const hit = rayPieces(map, to, df, dr);
        if (hit.length < 2) continue;
        const [front, back] = hit;
        if (front.p.color !== opp || back.p.color !== opp) continue; // both must be enemy pieces
        if (back.p.type === 'k') tags.add('pin');
        else if (VAL[back.p.type] > VAL[front.p.type]) tags.add('pin');
        else if (VAL[front.p.type] > VAL[back.p.type]) tags.add('skewer');
      }
    }

    // ---- discovered check: a different one of our own sliders now attacks the enemy king
    // through the square we just vacated
    const kingSq = (() => { for (const p of flat(board)) if (p.color === opp && p.type === 'k') return p.square; return null; })();
    if (kingSq) {
      for (const p of flat(board)) {
        if (p.color !== mover || p.square === to) continue;
        if (p.type !== 'b' && p.type !== 'r' && p.type !== 'q') continue;
        if (!g.attackers(kingSq, mover).includes(p.square)) continue;
        // does the ray from this slider to the king pass through the vacated `from` square?
        const df = Math.sign(fileOf(kingSq) - fileOf(p.square)), dr = Math.sign(rankOf(kingSq) - rankOf(p.square));
        let f = fileOf(p.square), r = rankOf(p.square), passes = false;
        for (let i = 0; i < 8; i++) {
          f += df; r += dr;
          const s = sqOf(f, r);
          if (!s) break;
          if (s === from) { passes = true; break; }
          if (s === kingSq) break;
        }
        if (passes) tags.add('discoveredCheck');
      }
    }

    // ---- discovered attack: same idea as discovered check, but the piece revealed by the move
    // now attacks a valuable or undefended enemy piece (not the king — that's discoveredCheck)
    for (const ep of flat(board)) {
      if (ep.color !== opp || ep.type === 'k') continue;
      for (const p of flat(board)) {
        if (p.color !== mover || p.square === to) continue;
        if (p.type !== 'b' && p.type !== 'r' && p.type !== 'q') continue;
        if (!g.attackers(ep.square, mover).includes(p.square)) continue;
        const df = Math.sign(fileOf(ep.square) - fileOf(p.square)), dr = Math.sign(rankOf(ep.square) - rankOf(p.square));
        if (df === 0 && dr === 0) continue;
        let f = fileOf(p.square), r = rankOf(p.square), passes = false;
        for (let i = 0; i < 8; i++) {
          f += df; r += dr;
          const s = sqOf(f, r);
          if (!s) break;
          if (s === from) { passes = true; break; }
          if (s === ep.square) break;
        }
        if (!passes) continue;
        const undefended = !g.isAttacked(ep.square, opp);
        if (undefended || VAL[ep.type] >= VAL[p.type]) tags.add('discoveredAttack');
      }
    }
    return Array.from(tags);
  }

  globalThis.SFA_Tactics = { detect, LABEL, ICON };
})();
