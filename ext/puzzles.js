// Stockfish Arrow — puzzles made from the mistakes found by Game Review.
(() => {
  'use strict';
  const Chess = globalThis.SFA_Chess;
  const SKIN = globalThis.SFA_SKIN;
  const PIECE = (code) => (SKIN ? SKIN.piece(code) : globalThis.SFA_PIECES[code]);
  const sfx = (m) => { if (!SKIN || !m) return; SKIN.play(m.san.includes('#') || m.san.includes('+') ? 'check' : m.flags.includes('k') || m.flags.includes('q') ? 'castle' : m.promotion ? 'promote' : m.captured ? 'capture' : 'move'); };
  const FILES = 'abcdefgh';
  const $ = (id) => document.getElementById(id);
  const boardEl = $('board'), arrowsEl = $('arrows');
  const CLS = { mistake: ['Mistake', '#ffa459'], blunder: ['Blunder', '#fa412d'], miss: ['Miss', '#ff7769'] };
  const TAG_ICON = { hangingPiece: '🎁', fork: '🔱', pin: '📌', skewer: '🗡️', discoveredCheck: '💥', discoveredAttack: '👁️' };

  const GAME = new URLSearchParams(location.search).get('game');
  const RUSH = new URLSearchParams(location.search).get('rush') === '1';
  const RUSH_SECONDS = 90, RUSH_COUNT = 5;
  let rushQueue = [], rushActive = false, rushSolved = 0, rushTimerEl, rushDeadline = 0, rushTick = 0;
  let all = [], filter = GAME ? 'game' : 'all', idx = 0;
  // a simple Leitner-box spaced-repetition schedule: solve it right on the first try and it moves
  // up a box (further out before it's due again); get it wrong and it drops back to box 0, due
  // again right away. box is stored on the puzzle itself (p.box, p.due) so it survives reloads.
  const SRS_LADDER_DAYS = [1, 3, 7, 16, 35];
  const DAY_MS = 86400000;
  function scheduleSolved(p) {
    p.box = Math.min((p.box || 0) + 1, SRS_LADDER_DAYS.length - 1);
    p.due = Date.now() + SRS_LADDER_DAYS[p.box] * DAY_MS;
  }
  function scheduleWrong(p) {
    p.box = 0;
    p.due = Date.now(); // due again right away, not after a delay
  }
  // streaks: puzzles solved in a row on the first try, and days in a row with a solve
  let streak = { cur: 0, best: 0, day: 0, lastDay: '', total: 0 };
  let clean = true;
  chrome.storage.local.get({ sfaStreak: streak }, (l) => { streak = { ...streak, ...l.sfaStreak }; renderStreak(); });
  const dayStr = (d) => d.toISOString().slice(0, 10);
  function renderStreak(bump) {
    const el = $('streak');
    if (!el) return;
    const today = dayStr(new Date());
    const y = dayStr(new Date(Date.now() - 864e5));
    const dayLive = streak.lastDay === today || streak.lastDay === y ? streak.day : 0;
    el.innerHTML =
      `<div class="sk${streak.cur ? ' hot' : ''}${bump ? ' bump' : ''}"><span class="sk-fire">🔥</span><b>${streak.cur}</b><small>Streak</small></div>` +
      `<div class="sk"><span class="sk-ic">🏆</span><b>${streak.best}</b><small>Best</small></div>` +
      `<div class="sk"><span class="sk-ic">📅</span><b>${dayLive}</b><small>Day${dayLive === 1 ? '' : 's'} in a row</small></div>` +
      `<div class="sk"><span class="sk-ic">✓</span><b>${streak.total}</b><small>Solved</small></div>`;
  }
  function onSolved() {
    const today = dayStr(new Date()), y = dayStr(new Date(Date.now() - 864e5));
    if (streak.lastDay !== today) streak.day = streak.lastDay === y ? streak.day + 1 : 1;
    streak.lastDay = today;
    streak.total++;
    if (clean) { streak.cur++; streak.best = Math.max(streak.best, streak.cur); }
    chrome.storage.local.set({ sfaStreak: streak });
    // also log it to the activity calendar the Stats page draws as a heatmap
    chrome.storage.local.get({ sfaActivity: {} }, (l) => {
      const act = l.sfaActivity || {};
      act[today] = act[today] || {};
      act[today].puzzles = (act[today].puzzles || 0) + 1;
      const cutoff = dayStr(new Date(Date.now() - 370 * 864e5));
      for (const k in act) if (k < cutoff) delete act[k];
      chrome.storage.local.set({ sfaActivity: act });
    });
    renderStreak(clean);
    setTimeout(renderList, 0);
  }
  function onWrong() { if (streak.cur) { streak.cur = 0; chrome.storage.local.set({ sfaStreak: streak }); renderStreak(); } clean = false; }
  let game = null, puzzle = null, orient = 'w', state = 'play', sel = null, hinted = false, lastMove = null;

  // ------------------------------------------------------------ storage
  function load(cb) {
    chrome.storage.local.get({ sfaPuzzles: [] }, (l) => { all = l.sfaPuzzles || []; cb && cb(); });
  }
  const saveAll = () => chrome.storage.local.set({ sfaPuzzles: all });
  const shown = () => rushActive ? rushQueue : (filter === 'unsolved' ? all.filter((p) => !p.solved) : filter === 'due' ? all.filter((p) => (p.due || 0) <= Date.now()) : filter === 'game' ? all.filter((p) => p.gk === GAME) : all);

  // ------------------------------------------------------------ board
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
    if (state === 'right' || state === 'wrong') {
      const [x, y] = sqXY(lastMove.to);
      h += `<div class="flash ${state}" style="left:${x * 12.5}%;top:${y * 12.5}%"></div>`;
    }
    const b = game.board();
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const p = b[r][f];
      if (!p) continue;
      const sq = FILES[f] + (8 - r);
      const [x, y] = sqXY(sq);
      const glow = hinted && state === 'play' && puzzle && sq === puzzle.pv[0].slice(0, 2);
      h += `<div class="pc${glow ? ' glow' : ''}" data-sq="${sq}" style="left:${x * 12.5}%;top:${y * 12.5}%;background-image:url(${PIECE(p.color + p.type)})"></div>`;
    }
    boardEl.innerHTML = h;
  }
  function arrow(uci, color) {
    const c = (sq) => { const [x, y] = sqXY(sq); return [x * 100 + 50, y * 100 + 50]; };
    const [ax, ay] = c(uci.slice(0, 2)), [bx, by] = c(uci.slice(2, 4));
    const l = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / l, uy = (by - ay) / l, nx = -uy, ny = ux;
    const w = 15, hl = 34, hw = 24;
    const tx = bx - ux * 8, ty = by - uy * 8, sx = tx - ux * hl, sy = ty - uy * hl;
    const p = (x, y) => `${x.toFixed(1)},${y.toFixed(1)}`;
    const pts = [p(ax + ux * 20 + nx * w / 2, ay + uy * 20 + ny * w / 2), p(sx + nx * w / 2, sy + ny * w / 2), p(sx + nx * hw, sy + ny * hw), p(tx, ty),
      p(sx - nx * hw, sy - ny * hw), p(sx - nx * w / 2, sy - ny * w / 2), p(ax + ux * 20 - nx * w / 2, ay + uy * 20 - ny * w / 2)].join(' ');
    arrowsEl.innerHTML = `<polygon points="${pts}" fill="${color}" opacity=".85"/>`;
  }

  // ------------------------------------------------------------ status
  function setStatus(kind, title, sub) {
    const st = $('status');
    st.className = 'status ' + kind;
    $('statusTitle').textContent = title;
    $('statusSub').textContent = sub || '';
    $('tile').className = 'status-tile ' + (kind === 'right' ? 'ok' : kind === 'wrong' ? 'bad' : orient === 'w' ? 'w' : 'b');
    $('tile').innerHTML = kind === 'right' ? '✓' : kind === 'wrong' ? '✕' : '';
  }
  const toMove = () => (orient === 'w' ? 'White' : 'Black');

  // ------------------------------------------------------------ puzzle flow
  function open(i) {
    const list = shown();
    clearTimeout(open.t);
    arrowsEl.innerHTML = '';
    sel = null; hinted = false; lastMove = null; clean = true;
    if (!list.length) {
      puzzle = null;
      game = new Chess();
      orient = 'w';
      state = 'empty';
      draw();
      setStatus('', all.length ? 'All solved!' : 'No puzzles yet', all.length ? 'Switch to "All" to practise them again.' : 'Run a Game Review on Chess.com or Lichess. Your mistakes, misses and blunders turn into puzzles here.');
      $('info').innerHTML = '';
      renderList();
      return;
    }
    idx = ((i % list.length) + list.length) % list.length;
    puzzle = list[idx];
    game = new Chess(puzzle.fen);
    orient = game.turn();
    state = 'play';
    draw();
    setStatus('', `${toMove()} to move`, 'Find the best move.');
    const [label, color] = CLS[puzzle.cls] || ['Mistake', '#ffa459'];
    const d = new Date(puzzle.date);
    $('info').innerHTML =
      `<div class="info-row"><span>In the game you played <b>${esc(puzzle.played)}</b></span><span class="tag" style="background:${color}">${label}</span></div>` +
      `<div class="info-row sub"><span>Move ${puzzle.moveNo} · ${d.toLocaleDateString()} · ${puzzle.site === 'lichess' ? 'Lichess' : 'Chess.com'}</span>` +
      (puzzle.url ? `<a href="${esc(puzzle.url)}" target="_blank" rel="noopener">Open game</a>` : '') + `</div>`;
    renderList();
    location.hash = puzzle.id;
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function tryMove(from, to) {
    if (state !== 'play' || !puzzle) return;
    const want = puzzle.pv[0];
    const piece = game.get(from);
    const promo = piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1') ? want[4] || 'q' : undefined;
    let m;
    try { m = game.move({ from, to, promotion: promo }); } catch (_) { m = null; }
    sel = null;
    if (!m) { draw(); return; }
    lastMove = m;
    const uci = m.from + m.to + (m.promotion || '');
    const correct = uci === want || (uci.slice(0, 4) === want.slice(0, 4) && !want[4]);
    if (rushActive) {
      sfx(m);
      setTimeout(() => SKIN && SKIN.play(correct ? 'correct' : 'wrong'), 180);
      puzzle.tries = (puzzle.tries || 0) + 1;
      if (correct) {
        rushSolved++;
        puzzle.solved = (puzzle.solved || 0) + 1;
        if (puzzle.tries === 1) scheduleSolved(puzzle);
        saveAll();
        onSolved();
      } else {
        scheduleWrong(puzzle);
        saveAll();
        onWrong();
      }
      state = correct ? 'right' : 'wrong';
      draw();
      setStatus(correct ? 'right' : 'wrong', correct ? 'Solved!' : `Not quite`, correct ? '' : `${puzzle.bestSan} was it.`);
      renderRushHud();
      open.t = setTimeout(() => { if (idx + 1 >= rushQueue.length) endRush(); else open(idx + 1); }, 550);
      return;
    }
    if (uci === want || (uci.slice(0, 4) === want.slice(0, 4) && !want[4])) {
      state = 'right';
      sfx(m);
      setTimeout(() => SKIN && SKIN.play('correct'), 180);
      puzzle.solved = (puzzle.solved || 0) + 1;
      puzzle.tries = (puzzle.tries || 0) + 1;
      if (puzzle.tries === 1) scheduleSolved(puzzle); // only a clean first-try solve earns a longer interval
      saveAll();
      onSolved();
      draw();
      setStatus('right', 'Best move!', puzzle.pv.length > 1 ? 'Watch how the line continues…' : 'Solved.');
      // play the engine's continuation so you see why it works
      let k = 1;
      const step = () => {
        if (state !== 'right' || k >= Math.min(puzzle.pv.length, 5)) {
          if (state === 'right') setStatus('right', 'Solved!', 'On to the next one.');
          return;
        }
        const u = puzzle.pv[k++];
        try { lastMove = game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch (_) { return; }
        sfx(lastMove);
        draw();
        open.t = setTimeout(step, 800);
      };
      open.t = setTimeout(step, 900);
    } else {
      state = 'wrong';
      sfx(m);
      setTimeout(() => SKIN && SKIN.play('wrong'), 180);
      onWrong();
      puzzle.tries = (puzzle.tries || 0) + 1;
      scheduleWrong(puzzle);
      saveAll();
      draw();
      setStatus('wrong', 'Not the best move', `${m.san} isn't it. Try again.`);
      open.t = setTimeout(() => {
        game.undo();
        lastMove = null;
        state = 'play';
        draw();
        setStatus('', `${toMove()} to move`, 'Find the best move.');
      }, 900);
    }
  }

  // click to move, or drag
  let drag = null;
  boardEl.addEventListener('pointerdown', (e) => {
    if (state !== 'play') return;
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
        moveDrag(e);
      }
    }
  });
  function moveDrag(e) {
    if (!drag) return;
    drag.el.style.left = ((e.clientX - drag.r.left - drag.w / 2) / drag.r.width) * 100 + '%';
    drag.el.style.top = ((e.clientY - drag.r.top - drag.w / 2) / drag.r.height) * 100 + '%';
  }
  boardEl.addEventListener('pointermove', moveDrag);
  boardEl.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const to = sqAt(e.clientX, e.clientY);
    const from = drag.sq;
    drag = null;
    if (to && to !== from) tryMove(from, to);
    else draw();
  });

  // ------------------------------------------------------------ list
  function renderList() {
    const list = shown();
    const solved = all.filter((p) => p.solved).length;
    const due = all.filter((p) => (p.due || 0) <= Date.now()).length;
    $('count').textContent = `${all.length} puzzle${all.length === 1 ? '' : 's'} · ${solved} solved · ${due} due today`;
    $('list').innerHTML = list.map((p, i) => {
      const [label, color] = CLS[p.cls] || ['Mistake', '#ffa459'];
      const tagIc = p.tags && p.tags[0] ? (TAG_ICON[p.tags[0]] || '') : '';
      return `<button type="button" class="item${i === idx && puzzle === p ? ' on' : ''}" data-i="${i}">` +
        `<span class="item-dot" style="background:${color}"></span><span class="item-t">${tagIc ? tagIc + ' ' : ''}Move ${p.moveNo}: ${esc(p.played)}</span>` +
        `<span class="item-s">${p.solved ? '✓' : label}</span></button>`;
    }).join('');
  }
  $('list').addEventListener('click', (e) => { const b = e.target.closest('.item'); if (b) open(+b.dataset.i); });
  $('filter').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    filter = b.dataset.v;
    for (const x of $('filter').children) x.classList.toggle('on', x === b);
    open(0);
  });

  // ------------------------------------------------------------ buttons
  $('hint').addEventListener('click', () => { if (state === 'play' && puzzle) { hinted = true; clean = false; draw(); setStatus('', `${toMove()} to move`, 'Hint: the outlined piece makes the best move.'); } });
  $('solution').addEventListener('click', () => {
    if (!puzzle || state !== 'play') return;
    clean = false; onWrong();
    arrow(puzzle.pv[0], '#81b64c');
    setStatus('', 'Solution', `${puzzle.bestSan} is the best move.`);
  });
  $('next').addEventListener('click', () => open(idx + 1));
  $('prev').addEventListener('click', () => open(idx - 1));
  $('retry').addEventListener('click', () => open(idx));
  $('del').addEventListener('click', () => {
    if (!puzzle) return;
    all = all.filter((p) => p !== puzzle);
    saveAll();
    open(idx);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') open(idx + 1);
    else if (e.key === 'ArrowLeft') open(idx - 1);
  });

  // match the theme you last used on Chess.com
  chrome.storage.local.get({ ccTheme: 'dark' }, (l) => {
    document.documentElement.classList.toggle('light-mode', l.ccTheme === 'light');
    document.documentElement.classList.toggle('dark-mode', l.ccTheme !== 'light');
  });

  // your Chess.com board, pieces and sounds (synced by the panel on chess.com)
  if (SKIN) SKIN.onChange(() => { try { draw(); } catch (_) {} });

  if (GAME) {
    $('fGame').hidden = false;
    for (const x of $('filter').children) x.classList.toggle('on', x.dataset.v === 'game');
  }

  // ------------------------------------------------------------ Daily Puzzle Rush
  // A short timed sprint through a handful of puzzles, launched from the popup. Prioritizes
  // puzzles that are due for spaced-repetition review, then anything unsolved, then just fills
  // in from the full set so there's always something to play even on a clean slate.
  function buildRushQueue() {
    const now = Date.now();
    const due = all.filter((p) => (p.due || 0) <= now);
    const unsolved = all.filter((p) => !p.solved && !due.includes(p));
    const rest = all.filter((p) => !due.includes(p) && !unsolved.includes(p));
    const pool = [...due, ...unsolved, ...rest];
    // shuffle lightly within the pool so a rush doesn't always start with the exact same puzzle
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    return pool.slice(0, RUSH_COUNT);
  }
  function renderRushHud() {
    const left = Math.max(0, Math.ceil((rushDeadline - Date.now()) / 1000));
    $('rushTimer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('rushProgress').textContent = `${rushSolved}/${rushQueue.length} solved`;
    $('rushHud').classList.toggle('low', left <= 15);
  }
  function endRush() {
    if (!rushActive) return;
    rushActive = false;
    clearInterval(rushTick);
    clearTimeout(open.t);
    const total = rushQueue.length;
    const ms = RUSH_SECONDS * 1000 - Math.max(0, rushDeadline - Date.now());
    chrome.storage.local.get({ sfaRushLog: [] }, (l) => {
      const log = l.sfaRushLog || [];
      log.unshift({ date: Date.now(), solved: rushSolved, total, ms });
      chrome.storage.local.set({ sfaRushLog: log.slice(0, 60) });
    });
    $('rushHud').hidden = true;
    puzzle = null;
    game = new Chess();
    state = 'empty';
    draw();
    const pct = total ? Math.round((rushSolved / total) * 100) : 0;
    setStatus(pct >= 80 ? 'right' : '', 'Rush over!', `Solved ${rushSolved} of ${total} (${pct}%). Close this tab, or refresh to run another.`);
    $('info').innerHTML = `<div class="info-row"><span>Nice work — head back to the popup to start another rush, or keep practicing below.</span></div>`;
    rushActive = false;
    filter = 'all';
    renderList();
  }
  function startRush() {
    rushQueue = buildRushQueue();
    if (!rushQueue.length) {
      setStatus('', 'No puzzles yet', 'Run a Game Review on Chess.com or Lichess first — your mistakes become puzzles here, and those are what Rush mode draws from.');
      return;
    }
    rushActive = true;
    rushSolved = 0;
    rushDeadline = Date.now() + RUSH_SECONDS * 1000;
    $('rushHud').hidden = false;
    renderRushHud();
    rushTick = setInterval(() => {
      renderRushHud();
      if (Date.now() >= rushDeadline) endRush();
    }, 250);
    open(0);
  }

  load(() => {
    if (RUSH) { startRush(); return; }
    const want = location.hash.slice(1);
    const i = want ? shown().findIndex((p) => p.id === want) : 0;
    open(Math.max(0, i));
  });
})();
