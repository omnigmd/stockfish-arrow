// Stockfish Arrow Coach: chess Q&A next to the board.
// Uses Chrome's built-in AI (Gemini Nano, on this device) when available, grounded in the
// position and Stockfish's lines, so its move advice comes from the engine, not from guessing.
// Without it, a built-in answerer covers the engine questions and the rules of chess.
(() => {
  'use strict';
  const Chess = globalThis.SFA_Chess, Explain = globalThis.SFA_Explain;
  const $ = (id) => document.getElementById(id);
  const log = $('log'), form = $('form'), q = $('q');
  let ctx = null; // {fen, lines, opening, lastMove, site}
  let session = null, mode = 'checking', busy = false;
  const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

  // ---------------------------------------------------------------- position helpers
  const sideName = (c) => (c === 'w' ? 'White' : 'Black');
  function board() { try { return ctx && ctx.fen ? new Chess(ctx.fen) : null; } catch (_) { return null; } }
  function san(fen, uci) { try { const c = new Chess(fen); return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }).san; } catch (_) { return uci; } }
  function pvSan(fen, pv, n) {
    try {
      const c = new Chess(fen), out = [];
      for (const u of pv.slice(0, n)) {
        const no = c.turn() === 'w' ? c.moveNumber() + '. ' : out.length ? '' : c.moveNumber() + '... ';
        out.push(no + c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }).san);
      }
      return out.join(' ');
    } catch (_) { return ''; }
  }
  // score from White's point of view
  function whiteScore(l, stm) {
    if (!l) return null;
    const s = stm === 'w' ? 1 : -1;
    return l.mate != null ? { mate: l.mate * s } : { cp: l.cp * s };
  }
  function fmt(ws) {
    if (!ws) return '?';
    if (ws.mate != null) return (ws.mate > 0 ? '+' : '-') + 'M' + Math.abs(ws.mate);
    const v = ws.cp / 100;
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }
  function verdict(ws) {
    if (!ws) return 'Stockfish is still thinking.';
    if (ws.mate != null) return `${ws.mate > 0 ? 'White' : 'Black'} has a forced checkmate in ${Math.abs(ws.mate)}.`;
    const v = ws.cp / 100, who = v > 0 ? 'White' : 'Black', a = Math.abs(v);
    if (a < 0.3) return 'The position is about equal.';
    if (a < 1) return `${who} is slightly better.`;
    if (a < 2.5) return `${who} is clearly better.`;
    if (a < 5) return `${who} is winning.`;
    return `${who} is completely winning.`;
  }
  function engineSummary() {
    const c = board();
    if (!c) return null;
    const stm = c.turn(), lines = (ctx && ctx.lines) || {};
    const out = [];
    for (let k = 1; k <= 3; k++) {
      const l = lines[k];
      if (l && l.pv && l.pv[0]) out.push({ k, san: san(ctx.fen, l.pv[0]), score: whiteScore(l, stm), line: pvSan(ctx.fen, l.pv, 6), depth: l.depth });
    }
    let why = null;
    try { why = Explain && lines[1] ? Explain.explain(ctx.fen, lines, {}) : null; } catch (_) {}
    return { c, stm, out, why };
  }

  // ---------------------------------------------------------------- built-in answers
  const RULES = [
    [/castl/, 'Castling is the one move where two pieces move at once. Move your king two squares toward a rook, and that rook jumps over to the square right next to the king, on the other side.\n\nYou can castle only if:\n• neither the king nor that rook has moved yet\n• the squares between them are empty\n• your king is not in check, doesn’t pass through an attacked square, and doesn’t land in check\n\nKingside (short) castling is written O-O, queenside (long) castling is O-O-O. On most sites you castle by dragging the king two squares.'],
    [/en ?passant|e\.p\b/, 'En passant: when a pawn moves two squares from its starting square and lands right beside one of your pawns, your pawn may capture it as if it had moved only one square. You move diagonally to the square it skipped over, and the pawn is removed. You can only do it on the very next move.'],
    [/promot|queen(ing)?\b.*pawn|pawn.*(end|last rank|other side)/, 'Promotion: when a pawn reaches the last rank, it must turn into a queen, rook, bishop or knight of the same colour (almost always a queen). It happens as part of the same move, and you can have more than one queen.'],
    [/stalemate/, 'Stalemate is a draw: the player to move is NOT in check but has no legal move. If you’re winning, watch out: leave the opponent’s king at least one legal move.'],
    [/checkmate|\bmate\b(?! in)/, 'Checkmate ends the game: the king is in check and there is no legal move that gets it out (it can’t move away, the check can’t be blocked, and the checking piece can’t be captured).'],
    [/\bcheck\b/, 'Check means the king is being attacked. You must get out of check right away, in one of three ways: move the king, block the attack, or capture the attacking piece. You can never make a move that leaves your own king in check.'],
    [/fifty|50.?move/, 'The 50-move rule: a player can claim a draw if 50 moves in a row (by each side) are played with no capture and no pawn move. Online sites usually apply it automatically.'],
    [/repetit|threefold/, 'Threefold repetition: if the same position appears three times with the same player to move (and the same castling and en passant rights), the game is a draw.'],
    [/insufficient|draw/, 'A game can be drawn by stalemate, threefold repetition, the 50-move rule, insufficient material (for example king against king, or king and bishop against king), or by agreement.'],
    [/knight/, 'The knight moves in an L shape: two squares in one direction and then one square sideways. It is the only piece that jumps over other pieces. A knight always lands on a square of the opposite colour.'],
    [/bishop/, 'The bishop moves any number of squares diagonally, but can’t jump over pieces. Each bishop stays on its own colour forever.'],
    [/rook/, 'The rook moves any number of squares in a straight line, along a rank or a file, but can’t jump over pieces. Rooks are strongest on open files and on the 7th rank.'],
    [/queen/, 'The queen moves any number of squares in any straight line: like a rook and a bishop combined. It is the most powerful piece (worth about 9 pawns).'],
    [/king/, 'The king moves one square in any direction (and can castle once per game). It can never move into check. Keep it safe in the opening and middlegame, and use it actively in the endgame.'],
    [/pawn/, 'Pawns move straight forward one square (two squares on their first move) but capture one square diagonally forward. They never move backward. A pawn that reaches the last rank promotes.'],
    [/worth|value|points/, 'Usual piece values: pawn 1, knight 3, bishop 3, rook 5, queen 9. The king is priceless. These are guides; activity and king safety matter too.'],
    [/fork/, 'A fork is one piece attacking two (or more) enemy pieces at once, so the opponent can only save one. Knights are famous for forks.'],
    [/skewer/, 'A skewer attacks a valuable piece that, when it moves out of the way, exposes a less valuable piece behind it on the same line.'],
    [/\bpin/, 'A pin: a piece can’t move (or shouldn’t) because that would expose a more valuable piece, or the king, behind it. Pinned to the king, it’s not allowed to move at all.'],
    [/discover/, 'A discovered attack: moving one piece out of the way reveals an attack by another piece behind it. If it gives check, it’s a discovered check.'],
    [/open(ing)?|start|beginn/, 'Opening tips: control the centre with pawns (e4, d4 / e5, d5), develop knights and bishops early, castle to keep your king safe, connect your rooks, and don’t move the same piece twice or bring the queen out too early without a reason.'],
    [/notation|algebraic|\bsan\b/, 'In algebraic notation, each square has a name (a1 to h8). A move is the piece letter (K, Q, R, B, N, nothing for a pawn) plus the target square: Nf3, e4. “x” means capture (Bxe5), “+” check, “#” checkmate, O-O castles kingside.'],
    [/fen/, 'FEN is a one-line text description of a position: the pieces rank by rank, whose move it is, castling rights, the en passant square and move counters. You can copy it with the ⧉ FEN button.'],
    [/touch/, 'Touch-move (over-the-board rule): if you deliberately touch one of your pieces, you must move it if you legally can; if you touch an opponent’s piece, you must capture it if you can.'],
  ];
  function quickAnswer(text) {
    const t = text.toLowerCase();
    const e = ctx && ctx.fen ? engineSummary() : null;
    const wantsMove = /best|good move|what (should|do) i (play|do)|next move|hint|recommend|suggest|which move|move now|play next/.test(t);
    const wantsWhy = /\bwhy\b|explain|reason/.test(t);
    const wantsEval = /winning|who.?s better|eval|advantage|score|ahead|losing/.test(t);
    const wantsThreat = /threat|opponent|danger|attack(ing)? me|what (does|is) (he|she|they)/.test(t);
    if ((wantsMove || wantsWhy || wantsEval || wantsThreat) && !e) return 'I don’t see a position yet. Open an analysis board, or start Scan on a board, and ask me again.';
    if (e && (wantsMove || wantsWhy || wantsEval || wantsThreat)) {
      if (!e.out.length) return 'Stockfish is still thinking about this position. Ask again in a second.';
      const b = e.out[0];
      if (e.c.isGameOver && e.c.isGameOver()) return e.c.isCheckmate() ? `It’s checkmate: ${sideName(e.stm === 'w' ? 'b' : 'w')} won.` : 'The game is over (draw).';
      if (wantsThreat) {
        if (e.why && e.why.threat) {
          let ts = e.why.threat;
          try { const parts = ctx.fen.split(' '); parts[1] = parts[1] === 'w' ? 'b' : 'w'; parts[3] = '-'; ts = san(parts.join(' '), e.why.threat); } catch (_) {}
          return `Your opponent is threatening **${ts}**. Stockfish’s answer is **${b.san}**: ${e.why.text}`;
        }
        return `I don’t see a direct threat right now. ${verdict(b.score)} Stockfish’s best move for ${sideName(e.stm)} is **${b.san}**.`;
      }
      if (wantsEval && !wantsMove) return `${verdict(b.score)} (Stockfish: ${fmt(b.score)} at depth ${b.depth}). The best move for ${sideName(e.stm)} is **${b.san}**.`;
      if (wantsWhy && !wantsMove) return e.why ? `**${b.san}**: ${e.why.title}. ${e.why.text}` : `Stockfish prefers **${b.san}** (${fmt(b.score)}). The main line is ${b.line}.`;
      let s = `Play **${b.san}** (${fmt(b.score)}). `;
      if (e.why) s += `${e.why.title}. ${e.why.text} `;
      s += `\nMain line: ${b.line}`;
      if (e.out[1]) s += `\nAlso good: **${e.out[1].san}** (${fmt(e.out[1].score)})`;
      return s;
    }
    for (const [re, ans] of RULES) if (re.test(t)) return ans;
    if (/how (do|does|can).*mov/.test(t)) return 'Ask about a specific piece, like “how does the knight move?”, and I’ll explain it.';
    return 'I can tell you the best move and why, who’s winning, what your opponent threatens, and explain any rule: castling, en passant, promotion, check, stalemate, draws, and how each piece moves.' + (mode === 'quick' ? '\n\nFor free-form answers, turn on Chrome’s built-in AI (see the note at the top).' : '');
  }

  // ---------------------------------------------------------------- Chrome built-in AI
  const LM = () => globalThis.LanguageModel || (globalThis.ai && globalThis.ai.languageModel) || null;
  const SYSTEM = `You are the Coach inside Stockfish Arrow, a chess helper. You help players of every level, kindly and clearly.
Rules:
- Keep answers short: 1 to 4 sentences unless the user asks for more.
- For any question about which move to play, who is better, or what a move does, rely ONLY on the "Engine" data given with the question. Never invent moves or evaluations. Write moves in standard algebraic notation (e.g. Nf3, exd5, O-O).
- If there is no position or the engine data is empty, say so and answer generally.
- For rules and general chess questions, answer from your own knowledge, accurately.
- Don't mention FEN strings unless asked.`;
  async function setupAI(userClick) {
    const api = LM();
    if (!api) return setMode('quick', 'Chrome’s built-in AI isn’t available in this browser. Using quick answers.');
    let a = 'unavailable';
    try { a = api.availability ? await api.availability({ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }) : (await api.capabilities()).available; } catch (_) {}
    if (a === 'readily') a = 'available'; else if (a === 'after-download') a = 'downloadable'; else if (a === 'no') a = 'unavailable';
    if (a === 'unavailable') { $('setup').hidden = false; $('setup').textContent = 'How to turn on'; return setMode('quick', 'Chrome’s built-in AI is off or not supported here. Using quick answers.'); }
    if ((a === 'downloadable' || a === 'downloading') && !userClick) {
      setMode('quick', 'Chrome’s AI needs a one-time download.');
      $('setup').hidden = false;
      return;
    }
    try {
      $('setup').hidden = true;
      setMode('quick', 'Downloading Chrome’s AI… 0%');
      session = await api.create({
        initialPrompts: [{ role: 'system', content: SYSTEM }],
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        monitor(m) { m.addEventListener('downloadprogress', (e) => { const p = e.total ? e.loaded / e.total : e.loaded; setMode('quick', `Downloading Chrome’s AI… ${Math.round(p * 100)}%`); }); }
      });
      setMode('ai', 'Chrome’s built-in AI · runs on this device');
    } catch (err) {
      session = null;
      $('setup').hidden = false;
      setMode('quick', 'Couldn’t start Chrome’s AI (' + (err && err.message ? err.message : err) + '). Using quick answers.');
    }
  }
  function setMode(m, note) {
    mode = m;
    const b = $('mode');
    b.textContent = m === 'ai' ? 'AI Coach' : 'Coach';
    b.className = 'ai-badge' + (m === 'ai' ? '' : ' quick');
    $('note').textContent = note || '';
    $('note').title = note || '';
  }
  $('setup').addEventListener('click', () => {
    if ($('setup').textContent === 'How to turn on') {
      add('bot', 'To turn on Chrome’s built-in AI:\n1. Use Chrome 138 or newer on Windows, Mac, Linux or a Chromebook Plus.\n2. Open chrome://settings/ai and switch on “On-device AI”.\n3. Reopen this Coach and press “Set up AI”. Chrome downloads the model once (it needs about 22 GB of free disk space and a computer with 16 GB of RAM or a graphics card with more than 4 GB of memory).\n\nUntil then I answer with the built-in quick answers, which still use Stockfish for every move question.');
      return;
    }
    setupAI(true);
  });

  function groundedPrompt(text) {
    const e = ctx && ctx.fen ? engineSummary() : null;
    let p = '';
    if (e) {
      p += `Position: ${sideName(e.stm)} to move${ctx.opening ? ' (opening: ' + ctx.opening + ')' : ''}.\n`;
      p += `FEN: ${ctx.fen}\n`;
      if (ctx.lastMove) p += `Last move played (from-to): ${ctx.lastMove}\n`;
      if (e.out.length) {
        p += `Engine (Stockfish, depth ${e.out[0].depth}), best moves for ${sideName(e.stm)}, scores from White's view:\n`;
        for (const o of e.out) p += `${o.k}. ${o.san} (${fmt(o.score)}), line: ${o.line}\n`;
        p += `Engine assessment: ${verdict(e.out[0].score)}\n`;
        if (e.why) p += `Why ${e.out[0].san} is best: ${e.why.title}. ${e.why.text}\n`;
      } else p += 'Engine: still thinking (no lines yet).\n';
    } else p += 'Position: none shown right now.\n';
    return p + `\nQuestion: ${text}`;
  }

  // ---------------------------------------------------------------- chat UI
  function esc(s) { return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
  function fmtMsg(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b class="mv">$1</b>'); }
  function add(who, text) {
    const d = document.createElement('div');
    d.className = 'msg ' + who;
    d.innerHTML = fmtMsg(text);
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }
  async function ask(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    form.querySelector('button').disabled = true;
    add('me', text);
    const hello = log.querySelector('.hello');
    if (hello) hello.remove();
    const out = add('bot', '');
    out.classList.add('typing');
    try {
      if (mode === 'ai' && session) {
        if (session.inputUsage != null && session.inputQuota && session.inputUsage > session.inputQuota * 0.7) {
          try { session.destroy(); } catch (_) {}
          session = await LM().create({ initialPrompts: [{ role: 'system', content: SYSTEM }] });
        }
        let acc = '';
        const stream = session.promptStreaming(groundedPrompt(text));
        for await (const chunk of stream) {
          acc = chunk.startsWith(acc) && acc ? chunk : acc + chunk; // older Chrome sent the whole text each time
          out.innerHTML = fmtMsg(acc);
          log.scrollTop = log.scrollHeight;
        }
        if (!acc.trim()) out.innerHTML = fmtMsg(quickAnswer(text));
      } else {
        await new Promise((r) => setTimeout(r, 260));
        out.innerHTML = fmtMsg(quickAnswer(text));
      }
    } catch (err) {
      out.innerHTML = fmtMsg(quickAnswer(text));
    }
    out.classList.remove('typing');
    log.scrollTop = log.scrollHeight;
    busy = false;
    form.querySelector('button').disabled = false;
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); const t = q.value; q.value = ''; ask(t); });
  $('chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });

  // context from the page we are embedded in (analysis panel or Scan)
  addEventListener('message', (e) => {
    const d = e.data;
    if (d && d.sfaCoach === 'context' && d.ctx && typeof d.ctx.fen === 'string') ctx = d.ctx;
  });
  // opened on its own (not embedded): standalone, no position
  const hello = document.createElement('div');
  hello.className = 'hello';
  hello.innerHTML = '<b>Ask the Coach</b>Ask about the position on the board or any chess rule.';
  log.appendChild(hello);
  setupAI(false);
  window.__sfaCoach = { ask, setCtx: (c) => (ctx = c), quickAnswer };
})();
