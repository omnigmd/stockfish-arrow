// Stockfish Arrow — Endgame Drills: classic theoretical endings, played out against perfect
// tablebase play. You play one side; after each of your moves the position is looked up in the
// Lichess 7-piece tablebase, which both (a) tells you whether your side's result (win/draw/loss)
// held up, and (b) supplies the opponent's reply, since tablebase data IS perfect play for these
// small positions — no engine search needed.
(() => {
  'use strict';
  const Chess = globalThis.SFA_Chess;
  const SKIN = globalThis.SFA_SKIN;
  const PIECE = (code) => (SKIN ? SKIN.piece(code) : globalThis.SFA_PIECES[code]);
  const sfx = (m) => { if (!SKIN || !m) return; SKIN.play(m.san.includes('#') || m.san.includes('+') ? 'check' : m.flags.includes('k') || m.flags.includes('q') ? 'castle' : m.promotion ? 'promote' : m.captured ? 'capture' : 'move'); };
  const FILES = 'abcdefgh';
  const $ = (id) => document.getElementById(id);
  const boardEl = $('board'), arrowsEl = $('arrows');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ------------------------------------------------------------ the drill library
  // Each entry: a classic named ending, the FEN to start from, which side the drill is normally
  // played as, and what that side is trying to achieve (win it, or hold the draw).
  const DRILLS = [
    { name: 'Lucena Position', side: 'w', goal: 'win', fen: '1K1k4/1P6/8/8/8/8/5r2/4R3 w - - 0 1',
      blurb: 'The textbook rook-endgame win: build a "bridge" with your rook to shield your king from checks while the pawn queens.' },
    { name: 'Philidor Position', side: 'b', goal: 'draw', fen: '8/8/1k6/8/K2P4/8/6r1/4R3 b - - 0 1',
      blurb: 'The defensive counterpart to Lucena — hold the third rank, then check from behind once the pawn advances, to force the draw.' },
    { name: 'King & Pawn vs King (opposition)', side: 'w', goal: 'win', fen: '8/8/4k3/4P3/4K3/8/8/8 w - - 0 1',
      blurb: 'The most fundamental pawn endgame: win the opposition to escort the pawn home.' },
    { name: 'King & Pawn vs King (the wrong side)', side: 'w', goal: 'draw', fen: '8/8/8/4k3/4P3/4K3/8/8 w - - 0 1',
      blurb: 'Same pawn, one square further back — now it\'s only a draw. See why the defender can always reach the right corner.' },
    { name: 'Two Bishops Mate', side: 'w', goal: 'win', fen: '7k/8/8/8/8/3B4/2B5/3K4 w - - 0 1',
      blurb: 'Drive the lone king to a corner with two bishops working together, then deliver mate.' },
    { name: 'King, Bishop & Knight Mate', side: 'w', goal: 'win', fen: '7k/8/8/8/8/2BK4/2N5/8 w - - 0 1',
      blurb: 'The hardest of the "basic" mates — force the king into the bishop\'s own corner.' },
    { name: 'Vancura Position', side: 'b', goal: 'draw', fen: '8/8/8/8/1K1k4/8/1P6/r5R1 b - - 0 1',
      blurb: 'A rook-pawn drawing technique: harass the pawn from the side and check the king from a distance.' },
    { name: 'Queen vs Rook Pawn (7th rank)', side: 'w', goal: 'win', fen: '8/5k2/8/8/8/8/1r4K1/Q7 w - - 0 1',
      blurb: 'A pure queen-vs-rook technique drill — corral the rook and king together to win the exchange back.' },
  ];

  // ------------------------------------------------------------ tablebase lookup
  // category is from the perspective of whoever is to move in the FEN handed to the API.
  const FLIP = { win: 'loss', loss: 'win', draw: 'draw', 'cursed-win': 'blessed-loss', 'blessed-loss': 'cursed-win', 'maybe-win': 'maybe-loss', 'maybe-loss': 'maybe-win', unknown: 'unknown' };
  const VERDICT_CLASS = { win: 'v-win', 'cursed-win': 'v-win', 'maybe-win': 'v-win', draw: 'v-draw', loss: 'v-loss', 'blessed-loss': 'v-loss', 'maybe-loss': 'v-loss', unknown: 'v-unknown' };
  const VERDICT_TEXT = { win: 'Winning', 'cursed-win': 'Winning (50-move rule risk)', 'maybe-win': 'Likely winning', draw: 'Drawn', loss: 'Losing', 'blessed-loss': 'Losing (50-move rule may save it)', 'maybe-loss': 'Likely losing', unknown: "Outside the tablebase — can't verify" };
  function tbLookup(fen) {
    return chrome.runtime.sendMessage({ type: 'tablebase', fen }).then((r) => (r && r.ok && r.data) ? r.data : null).catch(() => null);
  }
  function countPieces(fen) { return (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length; }
  // category as it applies to `forSide`, given the API's (always side-to-move) category
  function categoryFor(fen, apiCategory) {
    const stm = fen.split(' ')[1];
    return stm === drill.side ? apiCategory : FLIP[apiCategory] || apiCategory;
  }

  // ------------------------------------------------------------ board
  let game = null, drill = null, orient = 'w', lastMove = null, sel = null, busy = false, moveCount = 0;
  function sqXY(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return orient === 'w' ? [f, 7 - r] : [7 - f, r];
  }
  function sqAt(x, y) {
    const r = boardEl.getBoundingClientRect();
    let f = Math.floor(((x - r.left) / r.width) * 8), rk = 7 - Math.floor(((y - r.top) / r.height) * 8);
    if (f < 0 || f > 7 || rk < 0 || rk > 7) return null;
    if (orient === 'b') { f = 7 - f; rk = 7 - rk; }
    return FILES[f] + (rk + 1);
  }
  function draw() {
    if (!game) { boardEl.innerHTML = ''; arrowsEl.innerHTML = ''; return; }
    let h = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const light = (r + f) % 2 === 0;
      h += `<div class="sq ${light ? 'l' : 'd'}" style="left:${f * 12.5}%;top:${r * 12.5}%">`;
      if (f === 0) h += `<span class="co co-r">${orient === 'w' ? 8 - r : r + 1}</span>`;
      if (r === 7) h += `<span class="co co-f">${orient === 'w' ? FILES[f] : FILES[7 - f]}</span>`;
      h += '</div>';
    }
    if (lastMove) for (const s of [lastMove.from, lastMove.to]) { const [x, y] = sqXY(s); h += `<div class="hl" style="left:${x * 12.5}%;top:${y * 12.5}%"></div>`; }
    if (sel) {
      const [x, y] = sqXY(sel);
      h += `<div class="hl hl-sel" style="left:${x * 12.5}%;top:${y * 12.5}%"></div>`;
      for (const m of game.moves({ square: sel, verbose: true })) {
        const [mx, my] = sqXY(m.to);
        h += `<div class="dot${m.captured ? ' cap' : ''}" style="left:${mx * 12.5}%;top:${my * 12.5}%"></div>`;
      }
    }
    const b = game.board();
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const p = b[r][f];
      if (!p) continue;
      const sq = FILES[f] + (8 - r);
      const [x, y] = sqXY(sq);
      h += `<div class="pc" data-sq="${sq}" style="left:${x * 12.5}%;top:${y * 12.5}%;background-image:url(${PIECE(p.color + p.type)})"></div>`;
    }
    boardEl.innerHTML = h;
  }

  function setStatus(kind, title, sub) {
    const st = $('status');
    st.className = 'status' + (kind ? ' ' + kind : '');
    $('tile').className = 'status-tile ' + (kind === 'right' ? 'ok' : kind === 'wrong' ? 'bad' : orient === 'w' ? 'w' : 'b');
    $('tile').textContent = kind === 'right' ? '✓' : kind === 'wrong' ? '✕' : orient === 'w' ? '●' : '●';
    $('statusTitle').textContent = title;
    $('statusSub').textContent = sub || '';
  }
  function setVerdict(cat, extra) {
    const v = $('verdict');
    v.className = 'eg-verdict ' + (VERDICT_CLASS[cat] || 'v-unknown');
    v.textContent = (VERDICT_TEXT[cat] || 'Unknown') + (extra ? ' — ' + extra : '');
  }

  function renderPick() {
    const d = drill;
    $('pick').innerHTML = d
      ? `<b>${esc(d.name)}</b><p>${esc(d.blurb)}</p><span class="eg-goal ${d.goal}">${d.side === 'w' ? 'White' : 'Black'} to ${d.goal === 'win' ? 'win' : 'hold the draw'}</span>`
      : '';
  }
  function renderList() {
    $('count').textContent = `${DRILLS.length} drills`;
    $('list').innerHTML = DRILLS.map((d, i) => `<button type="button" class="item${drill === d ? ' on' : ''}" data-i="${i}">` +
      `<span class="item-dot" style="background:${d.goal === 'win' ? '#81b64c' : '#e8c547'}"></span><span class="item-t">${esc(d.name)}</span>` +
      `<span class="item-s">${d.side === 'w' ? '♔' : '♚'}</span></button>`).join('');
  }

  function endCheck() {
    if (game.isCheckmate()) {
      const winner = game.turn() === 'w' ? 'b' : 'w';
      const youWon = winner === drill.side;
      setStatus(youWon ? 'right' : 'wrong', youWon ? 'Checkmate — you converted it!' : 'Checkmate — the position got away from you', '');
      setVerdict(youWon ? 'win' : 'loss');
      return true;
    }
    if (game.isStalemate() || game.isDraw()) {
      const wanted = drill.goal === 'draw';
      setStatus(wanted ? 'right' : 'wrong', 'Drawn', wanted ? 'Exactly the result you were after.' : "The win slipped away — it's a draw now.");
      setVerdict('draw');
      return true;
    }
    return false;
  }

  function afterMove() {
    draw();
    if (endCheck()) return;
    if (countPieces(game.fen()) > 7) { setVerdict('unknown'); if (game.turn() !== drill.side) setStatus('', 'Opponent to move', "Past the tablebase's 7-piece range — play it out by feel."); else setStatus('', `${drill.side === 'w' ? 'White' : 'Black'} to move`, ''); return; }
    busy = true;
    tbLookup(game.fen()).then((data) => {
      busy = false;
      if (!data) { setVerdict('unknown'); return; }
      const cat = categoryFor(game.fen(), data.category);
      setVerdict(cat);
      if (game.turn() === drill.side) { setStatus('', `${drill.side === 'w' ? 'White' : 'Black'} to move`, `Your move. Current result: ${(VERDICT_TEXT[cat] || '').toLowerCase()}.`); return; }
      // opponent's turn: play the tablebase's own top move for them after a short beat
      setStatus('', 'Opponent is thinking…', '');
      const best = data.moves && data.moves[0];
      if (!best || !best.uci) return;
      setTimeout(() => {
        let m;
        try { m = game.move({ from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), promotion: best.uci[4] }); } catch (_) { m = null; }
        if (!m) return;
        lastMove = m;
        sfx(m);
        afterMove();
      }, 650);
    });
  }

  function tryMove(from, to) {
    if (busy || !game || game.turn() !== drill.side) return;
    const piece = game.get(from);
    const promo = piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined;
    let m;
    try { m = game.move({ from, to, promotion: promo }); } catch (_) { m = null; }
    sel = null;
    if (!m) { draw(); return; }
    lastMove = m;
    sfx(m);
    afterMove();
  }

  function loadDrill(d) {
    drill = d;
    game = new Chess(d.fen);
    orient = d.side;
    lastMove = null; sel = null; moveCount = 0;
    renderPick();
    renderList();
    setStatus('', `${d.side === 'w' ? 'White' : 'Black'} to move`, `Try to ${d.goal === 'win' ? 'convert the win' : 'hold the draw'}.`);
    setVerdict('unknown');
    draw();
    if (countPieces(game.fen()) <= 7) {
      tbLookup(game.fen()).then((data) => { if (data) setVerdict(categoryFor(game.fen(), data.category)); });
    }
  }

  // click to move, or drag
  let drag = null;
  boardEl.addEventListener('pointerdown', (e) => {
    if (busy || !game || game.turn() !== drill.side) return;
    const sq = sqAt(e.clientX, e.clientY);
    if (!sq) return;
    const p = game.get(sq);
    if (sel && sq !== sel && (!p || p.color !== game.turn())) { tryMove(sel, sq); return; }
    if (p && p.color === game.turn()) {
      sel = sq;
      draw();
      const el = boardEl.querySelector(`.pc[data-sq="${sq}"]`);
      if (el) {
        const r = boardEl.getBoundingClientRect();
        drag = { el, sq, w: r.width / 8, r };
        el.classList.add('dragging');
        boardEl.setPointerCapture(e.pointerId);
      }
    }
  });
  boardEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.el.style.left = ((e.clientX - drag.r.left - drag.w / 2) / drag.r.width) * 100 + '%';
    drag.el.style.top = ((e.clientY - drag.r.top - drag.w / 2) / drag.r.height) * 100 + '%';
  });
  boardEl.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const to = sqAt(e.clientX, e.clientY);
    const from = drag.sq;
    drag = null;
    if (to && to !== from) tryMove(from, to);
    else draw();
  });

  $('list').addEventListener('click', (e) => { const b = e.target.closest('.item'); if (b) loadDrill(DRILLS[+b.dataset.i]); });
  $('reset').addEventListener('click', () => { if (drill) loadDrill(drill); });
  $('undo').addEventListener('click', () => {
    if (!game || busy) return;
    game.undo(); game.undo(); // undo both the opponent's reply and your own last move
    lastMove = null; sel = null;
    draw();
    setStatus('', `${drill.side === 'w' ? 'White' : 'Black'} to move`, 'Move undone.');
    if (countPieces(game.fen()) <= 7) tbLookup(game.fen()).then((data) => { if (data) setVerdict(categoryFor(game.fen(), data.category)); });
  });

  renderList();
})();
