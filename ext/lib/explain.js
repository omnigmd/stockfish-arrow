// Stockfish Arrow — move explanations.
// Works out, in plain words, WHY Stockfish's best move is best: mates, material it wins, forks,
// pins, skewers, threats it makes or stops, development, king safety, passed pawns, and how much
// worse the alternatives are. Also classifies the move the way Chess.com's Game Review does
// (Brilliant, Great, Best, Book).
(() => {
  'use strict';
  const Chess = globalThis.SFA_Chess;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const FILES = 'abcdefgh';
  const SQUARES = [];
  for (let r = 8; r >= 1; r--) for (const f of FILES) SQUARES.push(f + r);
  const other = (c) => (c === 'w' ? 'b' : 'w');
  const side = (c) => (c === 'w' ? 'White' : 'Black');

  function load(fen) { try { return new Chess(fen); } catch (_) { return null; } }
  function play(ch, uci) {
    try { return ch.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch (_) { return null; }
  }
  // Same position with the other side to move ("what would they do if it were their turn?")
  function passTurn(ch) {
    const p = ch.fen().split(' ');
    p[1] = other(p[1]);
    p[3] = '-';
    return load(p.join(' '));
  }
  function material(ch, color) {
    let s = 0;
    for (const sq of SQUARES) { const pc = ch.get(sq); if (pc && pc.color === color && pc.type !== 'k') s += VAL[pc.type]; }
    return s;
  }
  function attackers(ch, sq, color) {
    try { return ch.attackers(sq, color); } catch (_) { return []; }
  }
  const lowest = (ch, list) => Math.min(...list.map((s) => VAL[ch.get(s).type]));

  // A piece is in danger if something attacks it and either nothing defends it or the cheapest
  // attacker is worth less than it.
  function hanging(ch, sq) {
    const pc = ch.get(sq);
    if (!pc || pc.type === 'k') return false;
    const att = attackers(ch, sq, other(pc.color));
    if (!att.length) return false;
    const def = attackers(ch, sq, pc.color);
    return !def.length || lowest(ch, att) < VAL[pc.type];
  }

  // Winning chances 0..100 for the side the score belongs to (same curve Lichess uses)
  function win(l) {
    if (!l) return 50;
    if (l.mate !== null && l.mate !== undefined) return l.mate > 0 ? 100 : 0;
    const c = Math.max(-1000, Math.min(1000, l.cp || 0));
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
  }

  // Walk the engine's main line until things calm down and measure who came out ahead.
  function pvMaterial(fen, pv, me) {
    const ch = load(fen);
    if (!ch) return { net: 0, plies: 0 };
    const start = material(ch, me) - material(ch, other(me));
    let plies = 0, best = 0, lastQuiet = 0;
    for (let i = 0; i < pv.length && i < 10; i++) {
      const m = play(ch, pv[i]);
      if (!m) break;
      plies = i + 1;
      if (!m.captured && !m.promotion && !ch.inCheck()) { lastQuiet = material(ch, me) - material(ch, other(me)) - start; best = plies; }
    }
    if (!best) lastQuiet = material(ch, me) - material(ch, other(me)) - start;
    return { net: lastQuiet, plies: best || plies };
  }

  // Ray scan for pins and skewers along the moved piece's lines.
  const DIRS = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };
  DIRS.q = DIRS.b.concat(DIRS.r);
  function lineTactics(ch, sq, me) {
    const pc = ch.get(sq);
    if (!pc || !DIRS[pc.type]) return [];
    const out = [];
    const f0 = FILES.indexOf(sq[0]), r0 = +sq[1];
    for (const [df, dr] of DIRS[pc.type]) {
      const hit = [];
      let f = f0 + df, r = r0 + dr;
      while (f >= 0 && f < 8 && r >= 1 && r <= 8 && hit.length < 2) {
        const s = FILES[f] + r, p = ch.get(s);
        if (p) { if (p.color === me) break; hit.push({ s, p }); }
        f += df; r += dr;
      }
      if (hit.length < 2) continue;
      const [a, b] = hit;
      if (VAL[b.p.type] > VAL[a.p.type] && 'kqr'.includes(b.p.type) && (a.p.type !== 'p' || b.p.type === 'k') && VAL[a.p.type] < VAL[pc.type] + 1)
        out.push({ kind: 'pin', sq: a.s, text: `pins the ${NAME[a.p.type]} to the ${NAME[b.p.type]}`, w: b.p.type === 'k' ? 6 : 5 });
      else if (VAL[a.p.type] > VAL[b.p.type] && (a.p.type === 'k' || VAL[a.p.type] > VAL[pc.type]))
        out.push({ kind: 'skewer', text: `skewers the ${NAME[a.p.type]} and the ${NAME[b.p.type]} behind it`, w: 7 });
    }
    return out;
  }

  // Can the side to move in `ch` deliver mate right now? Returns the SAN or null.
  function mateInOne(ch) {
    if (!ch) return null;
    for (const m of ch.moves({ verbose: true })) {
      ch.move(m);
      const mate = ch.isCheckmate();
      ch.undo();
      if (mate) return { san: m.san, uci: m.from + m.to };
    }
    return null;
  }
  // Biggest piece the side to move could simply take for free (or win in a cheap trade).
  function bestGrab(ch) {
    if (!ch) return null;
    let best = null;
    for (const m of ch.moves({ verbose: true })) {
      if (!m.captured) continue;
      const gain = VAL[m.captured] - (attackers(ch, m.to, other(m.color)).length ? VAL[m.piece] : 0);
      if (gain >= 2 && (!best || gain > best.gain)) best = { gain, san: m.san, uci: m.from + m.to, type: m.captured, sq: m.to };
    }
    return best;
  }

  const article = (w) => (/^[aeiou]/.test(w) ? 'an ' : 'a ');
  function joinList(xs) {
    if (xs.length <= 1) return xs[0] || '';
    return xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
  }
  // Scores in the text are from White's point of view, like everywhere on Chess.com
  function fmtScore(l, me) {
    const s = me === 'b' ? -1 : 1;
    if (l.mate !== null && l.mate !== undefined) return (l.mate * s > 0 ? '+M' : '-M') + Math.abs(l.mate);
    const v = ((l.cp || 0) * s) / 100;
    return (v >= 0 ? '+' : '') + v.toFixed(2);
  }
  function pvSan(fen, pv, n) {
    const ch = load(fen);
    if (!ch) return '';
    const p = fen.split(' ');
    let num = +p[5] || 1, black = p[1] === 'b', out = [];
    for (let i = 0; i < pv.length && i < n; i++) {
      const m = play(ch, pv[i]);
      if (!m) break;
      if (!black) out.push(num + '. ' + m.san);
      else out.push((i === 0 ? num + '... ' : '') + m.san);
      if (black) num++;
      black = !black;
    }
    return out.join(' ');
  }

  // lines: { 1: {cp, mate, pv, depth}, 2: …, 3: … } with scores from the side to move's view.
  // opts: { openings } (FEN key -> [eco, name])
  function explain(fen, lines, opts = {}) {
    const best = lines[1];
    if (!best || !best.pv || !best.pv[0]) return null;
    const before = load(fen);
    if (!before) return null;
    const me = before.turn(), them = other(me);
    const uci = best.pv[0];
    const after = load(fen);
    const mv = play(after, uci);
    if (!mv) return null;
    const san = mv.san;
    const reasons = []; // { text, w } — higher w = more important
    let threat = null; // opponent move this one prevents (drawn as a red arrow)
    const add = (text, w) => reasons.push({ text, w });
    const moved = mv.promotion || mv.piece;
    const movedName = NAME[moved];
    const wasCheck = before.inCheck();
    const fullmove = +fen.split(' ')[5] || 1;

    // ---- checkmate / forced mate
    if (after.isCheckmate()) {
      return finish('best', `${san} is checkmate`, [`${san} ends the game on the spot — ${side(them)}'s king has no escape.`]);
    }
    const mating = best.mate !== null && best.mate !== undefined && best.mate > 0;
    const mated = best.mate !== null && best.mate !== undefined && best.mate < 0;

    // ---- getting out of check
    if (wasCheck) {
      if (mv.captured) add(`gets out of check by capturing the checking ${NAME[mv.captured]}`, 9);
      else if (mv.piece === 'k') add('steps the king out of check', 6);
      else add(`blocks the check with the ${NAME[mv.piece]}`, 6);
    }

    // ---- castling / promotion
    if (mv.flags.includes('k') || mv.flags.includes('q')) add('castles, tucking the king into safety and bringing the rook into the game', 6);
    if (mv.promotion) add(`promotes the pawn to ${article(NAME[mv.promotion])}${NAME[mv.promotion]}`, 10);

    // ---- material
    const pm = pvMaterial(fen, best.pv, me);
    if (mv.captured && !wasCheck) {
      const cv = VAL[mv.captured], defenders = attackers(after, mv.to, them);
      if (!defenders.length) add(`wins the ${NAME[mv.captured]} on ${mv.to} for free`, 9);
      else if (cv > VAL[mv.piece]) add(`takes the ${NAME[mv.captured]} with the ${NAME[mv.piece]}, winning material`, 8);
      else if (cv === VAL[mv.piece]) add(`trades ${NAME[mv.piece] === NAME[mv.captured] ? NAME[mv.piece] + 's' : 'pieces'} on ${mv.to}`, 3);
      else add(`captures the ${NAME[mv.captured]} on ${mv.to}`, 3);
    }

    // ---- what the move attacks
    let forkTargets = [];
    const targets = [];
    for (const sq of SQUARES) {
      const pc = after.get(sq);
      if (!pc || pc.color !== them) continue;
      if (!attackers(after, sq, me).includes(mv.to)) continue;
      const defended = attackers(after, sq, them).length > 0;
      if (pc.type === 'k' || VAL[pc.type] > VAL[moved] || !defended) targets.push({ sq, pc, defended });
    }
    // Only count attacks the opponent can't answer by simply taking the attacker for free
    const attackerSafe = !hanging(after, mv.to) || mv.san.includes('+');
    if (targets.length >= 2 && attackerSafe) {
      forkTargets = targets.sort((a, b) => VAL[b.pc.type] - VAL[a.pc.type]).slice(0, 2);
      add(`forks the ${forkTargets.map((t) => NAME[t.pc.type]).join(' and the ')}`, 10);
    } else if (mv.san.includes('+')) {
      add('gives check', 2);
    } else if (targets.length === 1 && attackerSafe && targets[0].pc.type !== 'k') {
      const t = targets[0];
      add(`attacks the ${t.defended ? '' : 'undefended '}${NAME[t.pc.type]} on ${t.sq}`, 5);
    }

    // ---- pins & skewers
    for (const t of lineTactics(after, mv.to, me)) {
      add(t.text, t.w);
      if (t.sq) for (let i = reasons.length - 1; i >= 0; i--) if (reasons[i].text.endsWith(' on ' + t.sq) && /^attacks/.test(reasons[i].text)) reasons.splice(i, 1);
    }

    // ---- discovered attacks (another of our pieces now hits something big)
    if (!forkTargets.length) {
      for (const sq of SQUARES) {
        const pc = after.get(sq);
        if (!pc || pc.color !== them || VAL[pc.type] < 5) continue;
        const now = attackers(after, sq, me).filter((s) => s !== mv.to);
        const was = attackers(before, sq, me);
        const fresh = now.filter((s) => !was.includes(s));
        if (fresh.length) {
          add(pc.type === 'k' ? 'uncovers a discovered check' : `uncovers an attack on the ${NAME[pc.type]}`, 7);
          break;
        }
      }
    }

    // ---- defence: saving a piece, protecting another, stopping threats
    if (!wasCheck) {
      if (hanging(before, mv.from) && !hanging(after, mv.to) && !mv.captured) {
        add(`moves the ${NAME[mv.piece]} out of danger`, 7);
        const a = attackers(before, mv.from, them);
        if (a.length) threat = a.sort((x, y) => VAL[before.get(x).type] - VAL[before.get(y).type])[0] + mv.from;
      }
      for (const sq of SQUARES) {
        if (sq === mv.from) continue;
        const pc = before.get(sq);
        if (!pc || pc.color !== me || pc.type === 'k' || VAL[pc.type] < 3) continue;
        if (hanging(before, sq) && after.get(sq) && !hanging(after, sq)) { add(`protects the ${NAME[pc.type]} on ${sq}`, 6); break; }
      }
      const threatBefore = mateInOne(passTurn(before));
      if (threatBefore && !mateInOne(after)) { add(`stops the threat of ${threatBefore.san}`, 11); threat = threatBefore.uci; }
      else {
        const grab = bestGrab(passTurn(before));
        const grabAfter = bestGrab(load(after.fen()));
        if (grab && (!grabAfter || grabAfter.gain < grab.gain) && !reasons.some((r) => /danger|protects/.test(r.text))) {
          add(`deals with the threat to the ${NAME[grab.type]} on ${grab.sq}`, 6);
          threat = grab.uci;
        } else if (grab && (!grabAfter || grabAfter.gain < grab.gain)) threat = grab.uci;
      }
    }

    // ---- plans: development, centre, rooks, passed pawns
    const homeRank = me === 'w' ? '1' : '8';
    if (fullmove <= 14 && (mv.piece === 'n' || mv.piece === 'b') && mv.from[1] === homeRank && !mv.captured)
      add(`develops the ${NAME[mv.piece]}${/^[c-f][3-6]$/.test(mv.to) ? ' toward the center' : ''}`, 4);
    if (mv.piece === 'p' && fullmove <= 14 && /^[cde][45]$/.test(mv.to) && !mv.captured)
      add('grabs space in the center', 3);
    if (mv.piece === 'r' && !mv.captured) {
      let own = 0, opp = 0;
      for (let r = 1; r <= 8; r++) {
        const p = after.get(mv.to[0] + r);
        if (p && p.type === 'p') p.color === me ? own++ : opp++;
      }
      if (!own && mv.from[0] !== mv.to[0]) add(opp ? 'puts the rook on a half-open file' : 'takes the open file with the rook', 3);
    }
    if (mv.piece === 'p') {
      const f = FILES.indexOf(mv.to[0]), r = +mv.to[1];
      let passed = true;
      for (const ff of [f - 1, f, f + 1]) {
        if (ff < 0 || ff > 7) continue;
        for (let rr = 1; rr <= 8; rr++) {
          if (me === 'w' ? rr <= r : rr >= r) continue;
          const p = after.get(FILES[ff] + rr);
          if (p && p.type === 'p' && p.color === them) passed = false;
        }
      }
      if (passed && !mv.promotion && (me === 'w' ? r >= 5 : r <= 4)) add('pushes the passed pawn closer to promotion', 5);
    }
    if (mv.piece === 'k' && !wasCheck && !mv.flags.includes('k') && !mv.flags.includes('q') && material(after, me) + material(after, them) <= 26)
      add('activates the king for the endgame', 3);

    // ---- sacrifice?
    const sacrifice = !wasCheck && VAL[mv.piece] >= 3 && hanging(after, mv.to) && (VAL[mv.captured] || 0) < VAL[mv.piece] - 1;
    if (sacrifice) add(`offers the ${NAME[mv.piece]} — taking it would be a mistake`, 9);

    // ---- classification (same buckets as Chess.com Game Review)
    const second = lines[2] && lines[2].pv && lines[2].pv[0] ? lines[2] : null;
    const drop = second ? win(best) - win(second) : 0;
    const key = after.fen().split(' ').slice(0, 3).join(' ');
    const book = opts.openings && fullmove <= 16 && opts.openings[key];
    let cls = 'best';
    if (book && !mating && Math.abs(best.cp || 0) < 150) cls = 'book';
    else if (sacrifice && win(best) >= 50 && (pm.net >= -1 || mating)) cls = 'brilliant';
    else if (second && drop >= 20 && win(best) >= 35 && !wasCheck && !(mv.captured && !attackers(after, mv.to, them).length)) cls = 'great';

    // ---- sentences
    reasons.sort((a, b) => b.w - a.w);
    const top = reasons.slice(0, 3).map((r) => r.text);
    const sentences = [];
    if (top.length) sentences.push(`${san} ${joinList(top)}.`);
    else if (moved === 'p') sentences.push(`${san} is the most accurate move here, gaining space without creating weaknesses.`);
    else sentences.push(`${san} is the most accurate move here, putting the ${movedName} on a better square.`);
    if (reasons.length < 2 && !mating && !mated && best.pv.length >= 3) {
      const nextMine = uciSan(afterReply(fen, best.pv), best.pv[2]);
      if (nextMine && !(second && uciSan(fen, second.pv[0]) === nextMine)) sentences.push(`The idea is to follow up with ${nextMine}.`);
    }

    if (mating) {
      sentences.push(best.mate === 1 ? `It's mate next move.` : `It leads to a forced checkmate in ${best.mate}: ${pvSan(fen, best.pv, Math.min(best.pv.length, best.mate * 2 - 1))}.`);
    } else if (mated) {
      sentences.push(`${side(me)} is getting mated whatever happens, but this holds out the longest.`);
    } else {
      if (pm.net >= 1 && win(best) >= 58 && !reasons.some((r) => /wins the|winning material|captur|takes|forks|skewers/.test(r.text)))
        sentences.push(`After ${pvSan(fen, best.pv, Math.min(pm.plies, 6))}, ${side(me)} comes out ${pm.net >= 3 ? 'a piece' : pm.net === 1 ? 'a pawn' : pm.net + ' points'} ahead.`);
      else if (pm.net <= -2 && cls !== 'brilliant')
        sentences.push(`It gives up some material, but the position that follows is worth more.`);
      const w = win(best);
      const st = w >= 85 ? 'winning' : w >= 65 ? 'clearly better' : w >= 55 ? 'slightly better' : w > 45 ? 'equal' : w > 35 ? 'slightly worse' : w > 15 ? 'worse' : 'losing';
      sentences.push(st === 'equal' ? `The position stays balanced (${fmtScore(best, me)}).` : `${side(me)} is ${st} (${fmtScore(best, me)}).`);
    }
    if (second && !mating) {
      const alt = uciSan(fen, second.pv[0]);
      if (drop >= 20) sentences.push(`It's the only good move — ${alt} would drop to ${fmtScore(second, me)}.`);
      else if (drop >= 8) sentences.push(`${alt} is the next best, but it's weaker (${fmtScore(second, me)}).`);
      else if (drop < 3) sentences.push(`${alt} is about as good.`);
    }
    const res = finish(cls, null, sentences);
    if (book) res.opening = book[1];
    return res;

    function finish(c, title, text) {
      const titles = {
        best: `${san} is best`,
        brilliant: `${san} is brilliant`,
        great: `${san} is a great move`,
        book: `${san} is a book move`,
      };
      return { cls: c, title: title || titles[c], text: text.join(' '), san, uci, threat, line: pvSan(fen, best.pv, 8) };
    }
  }

  function afterReply(fen, pv) {
    const ch = load(fen);
    if (!ch || !play(ch, pv[0]) || !play(ch, pv[1])) return null;
    return ch.fen();
  }
  function uciSan(fen, uci) {
    if (!fen) return null;
    const ch = load(fen);
    const m = ch && play(ch, uci);
    return m ? m.san : uci;
  }

  // Opening name for a list of positions (deepest known one wins), like Chess.com's opening bar.
  function openingFor(fens, openings) {
    if (!openings) return null;
    for (let i = fens.length - 1; i >= 0; i--) {
      const k = fens[i].split(' ').slice(0, 3).join(' ');
      if (openings[k]) return openings[k];
    }
    return null;
  }

  globalThis.SFA_Explain = { explain, openingFor, win };
})();
