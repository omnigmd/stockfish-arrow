// Stockfish Arrow v5 — content script
// Reads the board on Chess.com / Lichess, works out the exact position, asks Stockfish for the best
// moves, and draws arrows, an eval bar, a lines panel, move grades and threats.

(() => {
  'use strict';

  const Chess = globalThis.SFA_Chess;
  const SITE = location.hostname.includes('lichess') ? 'lichess' : 'chesscom';
  const FILES = 'abcdefgh';
  const DEFAULTS = {
    enabled: true,
    engine: 'full', // 'full' | 'lite'
    mode: 'depth', // 'depth' | 'time'
    depth: 20,
    seconds: 2,
    multipv: 3,
    side: 'auto',
    evalBar: true,
    panel: true,
    grade: true,
    threat: false,
    followup: true,
    highlight: true,
    myTurnOnly: false,
    reveal: 'always' // 'always' | 'hint' (hold/press H to show)
  };
  // Arrow colours
  const ARROW = {
    lines: ['#81b64c', '#f7c631', '#5c8bb0'], // best, 2nd, 3rd
    reply: '#e6e6e6',
    threat: '#fa412d'
  };
  // Chess.com-style move labels and icons live in lib/grade.js (shared with the website)
  const G = globalThis.SFA_grade;
  const GRADES = G.GRADES;

  let settings = { ...DEFAULTS };
  let panelPos = null; // {x, y} if the user dragged the panel
  let panelCollapsed = false;
  let hintShown = false; // in 'hint' mode: revealed for the current position
  let paused = false; // live game against a person: analysis is switched off

  // ------------------------------------------------------------------ fair-play guard
  // Engine help only runs where it's fair: analysis boards, studies, lessons and games against
  // the computer. On live or daily games against people it pauses itself.
  function pageAllowed() {
    const path = location.pathname;
    if (SITE === 'chesscom') {
      return /^\/(analysis|play\/computer|game\/computer|practice|lessons|explorer|drills|openings)(\/|$)/.test(path);
    }
    if (/^\/(analysis|study|editor|practice|learn|opening|broadcast)(\/|$)/.test(path)) return true;
    // a Lichess game page: allowed only against Stockfish
    const players = document.querySelectorAll('.ruser-top, .ruser-bottom, .ruser');
    for (const el of players) if (/Stockfish|level\s*\d/i.test(el.textContent || '')) return true;
    return false;
  }
  let pausedNote = null;
  function showPaused(on) {
    if (on && !pausedNote) {
      pausedNote = document.createElement('div');
      pausedNote.id = 'sfa-paused';
      pausedNote.innerHTML = '<b>Stockfish Arrow is paused</b><span>Engine help is off in games against people. It works on analysis boards and games against the computer.</span><button title="Hide">×</button>';
      pausedNote.querySelector('button').onclick = () => { pausedNote.style.display = 'none'; };
      document.documentElement.appendChild(pausedNote);
    }
    if (pausedNote && !on) { pausedNote.remove(); pausedNote = null; }
  }

  // Current analysis state
  let pos = null; // { fen, stm, prevFen, lastUci, lastSan, exact, source }
  let reqId = 0;
  let lines = {}; // multipv -> { depth, cp, mate, pv, san, nps }
  let threat = null; // { depth, cp, mate, pv, san }
  let engineLabel = '';
  let searchDone = false;

  // Memory between positions
  const evalCache = new Map(); // fenKey -> { depth, whiteCp, whiteMate, best, second }
  const gradeCache = new Map(); // fenKey of the position after a move -> grade (for "Miss" detection)
  let lastSig = ''; // board signature, so an unchanged board isn't re-resolved 5x a second
  let preview = 0; // panel line being hovered (draws its moves as numbered arrows)
  let lastOpening = null;
  let lastExactFen = null; // last FEN we were certain about (for move-diff detection)
  let moveListKey = '';
  let moveListPositions = null; // [{ fen, uci, san }] for the replayed move list

  let boardEl = null;
  let flipped = false;

  // ------------------------------------------------------------------ settings
  chrome.storage.sync.get(DEFAULTS, (s) => {
    settings = { ...DEFAULTS, ...s };
    chrome.storage.local.get({ panelPos: null, panelCollapsed: false }, (l) => {
      panelPos = l.panelPos;
      panelCollapsed = l.panelCollapsed;
      refresh(true);
    });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const engineChanged = ['engine', 'mode', 'depth', 'seconds', 'multipv', 'threat', 'side'].some((k) => k in changes);
    for (const k in changes) settings[k] = changes[k].newValue;
    refresh(engineChanged);
    scheduleRender();
  });

  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && (e.key === 'S' || e.key === 's')) {
      chrome.storage.sync.set({ enabled: !settings.enabled });
      return;
    }
    const typing = e.target && e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]');
    if (typing) return;
    if (e.altKey && e.shiftKey && (e.key === 'C' || e.key === 'c') && pos && !paused) {
      navigator.clipboard.writeText(pos.fen).then(() => toast('FEN copied')).catch(() => {});
      return;
    }
    if (!e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'h' || e.key === 'H') && settings.reveal === 'hint') {
      hintShown = !hintShown;
      scheduleRender();
    }
  });
  function toast(text) {
    const t = document.createElement('div');
    t.className = 'sfa-toast';
    t.textContent = text;
    document.documentElement.appendChild(t);
    setTimeout(() => t.remove(), 1600);
  }

  // ------------------------------------------------------------------ helpers
  const isWhite = (p) => p && p === p.toUpperCase();
  const fenKey = (fen) => fen.split(' ').slice(0, 4).join(' ');
  const placementOf = (fen) => fen.split(' ')[0];
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function winPct(whiteCp, mate, forWhite) {
    let w;
    if (mate !== null && mate !== undefined) w = mate > 0 ? 100 : 0;
    else w = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * whiteCp)) - 1);
    return forWhite ? w : 100 - w;
  }

  // Score of a line from White's point of view
  function whiteScore(line, stm) {
    const s = stm === 'w' ? 1 : -1;
    return {
      cp: line.cp === null || line.cp === undefined ? null : line.cp * s,
      mate: line.mate === null || line.mate === undefined ? null : line.mate * s
    };
  }

  function formatScore(sc) {
    if (sc.mate !== null) return (sc.mate > 0 ? '#' : '#-') + Math.abs(sc.mate);
    if (sc.cp === null) return '…';
    const v = sc.cp / 100;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
  }

  function pvToSan(fen, pv, max) {
    const out = [];
    try {
      const g = new Chess(fen);
      for (const uci of pv.slice(0, max)) {
        const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
        if (!m) break;
        out.push(m.san);
      }
    } catch (_) {}
    return out;
  }

  // ------------------------------------------------------------------ board reading
  function findBoard() {
    if (SITE === 'lichess') {
      const boards = [...document.querySelectorAll('cg-board')];
      return boards.find((b) => b.offsetWidth > 100) || null;
    }
    const cands = [...document.querySelectorAll('wc-chess-board, chess-board, .board')];
    return cands.find((b) => b.offsetWidth > 100 && b.querySelector('.piece')) || null;
  }

  const emptyGrid = () => Array.from({ length: 8 }, () => Array(8).fill(null)); // grid[rank][file]

  function readChessCom(board) {
    const grid = emptyGrid();
    let count = 0;
    for (const el of board.querySelectorAll('.piece')) {
      if (el.closest('.promotion-window')) continue;
      let type = null, sq = null;
      for (const c of el.classList) {
        if (/^[wb][pnbrqk]$/.test(c)) type = c;
        else if (/^square-\d\d$/.test(c)) sq = c;
      }
      if (!type || !sq) continue;
      const f = +sq[7] - 1, r = +sq[8] - 1;
      if (f < 0 || f > 7 || r < 0 || r > 7) continue;
      grid[r][f] = type[0] === 'w' ? type[1].toUpperCase() : type[1];
      count++;
    }
    if (!count) return null;
    let lastTo = null;
    for (const el of board.querySelectorAll('.highlight')) {
      const sq = [...el.classList].find((c) => /^square-\d\d$/.test(c));
      if (!sq) continue;
      const f = +sq[7] - 1, r = +sq[8] - 1;
      if (grid[r] && grid[r][f]) { lastTo = [f, r]; break; }
    }
    return { grid, flipped: board.classList.contains('flipped'), lastTo };
  }

  function parseTranslate(el) {
    const m = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px/.exec(el.style.transform || '');
    return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
  }

  function readLichess(board) {
    const wrap = board.closest('.cg-wrap');
    const isFlipped = !!(wrap && wrap.classList.contains('orientation-black'));
    const size = board.getBoundingClientRect().width / 8;
    if (!size) return null;
    const toSquare = (xy) => {
      const fx = Math.round(xy[0] / size), fy = Math.round(xy[1] / size);
      if (fx < 0 || fx > 7 || fy < 0 || fy > 7) return null;
      return isFlipped ? [7 - fx, fy] : [fx, 7 - fy];
    };
    const roles = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
    const grid = emptyGrid();
    let count = 0;
    for (const el of board.querySelectorAll('piece')) {
      const cl = el.classList;
      if (cl.contains('ghost') || cl.contains('fading') || cl.contains('dragging')) continue;
      const role = Object.keys(roles).find((r) => cl.contains(r));
      const color = cl.contains('white') ? 'w' : cl.contains('black') ? 'b' : null;
      const xy = parseTranslate(el);
      if (!role || !color || !xy) continue;
      const sq = toSquare(xy);
      if (!sq) continue;
      grid[sq[1]][sq[0]] = color === 'w' ? roles[role].toUpperCase() : roles[role];
      count++;
    }
    if (!count) return null;
    let lastTo = null;
    for (const el of board.querySelectorAll('square.last-move')) {
      const xy = parseTranslate(el);
      const sq = xy && toSquare(xy);
      if (sq && grid[sq[1]][sq[0]]) { lastTo = sq; break; }
    }
    return { grid, flipped: isFlipped, lastTo };
  }

  function gridToPlacement(grid) {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      let s = '', empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = grid[r][f];
        if (!p) { empty++; continue; }
        if (empty) { s += empty; empty = 0; }
        s += p;
      }
      if (empty) s += empty;
      rows.push(s);
    }
    return rows.join('/');
  }

  // ------------------------------------------------------------------ move list reading
  const FIGURINES = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N' };
  const SAN_RE = /(O-O-O|O-O|0-0-0|0-0|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?)[+#]?/;

  function cleanSan(text) {
    if (!text) return null;
    let t = text.replace(/[♔♕♖♗♘♚♛♜♝♞]/g, (c) => FIGURINES[c]).replace(/\s+/g, '');
    t = t.replace(/^\d+\.+/, '');
    const m = SAN_RE.exec(t);
    if (!m) return null;
    return m[1].replace(/0/g, 'O');
  }

  function nodeText(el) {
    // Chess.com shows pieces as icon spans with data-figurine="N"; put the letter back in place.
    if (!el.querySelector('[data-figurine]')) return el.textContent;
    const clone = el.cloneNode(true);
    for (const f of clone.querySelectorAll('[data-figurine]')) f.replaceWith(f.getAttribute('data-figurine'));
    return clone.textContent;
  }

  function readMoveList() {
    let els = [];
    if (SITE === 'lichess') {
      els = [...document.querySelectorAll('l4x kwdb, rm6 kwdb')];
      if (!els.length) els = [...document.querySelectorAll('.tview2 > move')].map((m) => m.querySelector('san') || m);
    } else {
      const seen = new Set();
      for (const el of document.querySelectorAll(
        'wc-simple-move-list .node, vertical-move-list .node, .move-list-wrapper .node, .play-controller-moves .node, .move-list .node'
      )) {
        if (seen.has(el)) continue;
        if (el.closest('.subline, .move-list-variation, .variation')) continue;
        seen.add(el);
        els.push(el);
      }
    }
    const out = [];
    for (const el of els) {
      const s = cleanSan(nodeText(el));
      if (s) out.push(s);
    }
    return out;
  }

  function replayMoves(sans) {
    const key = sans.join(' ');
    if (key === moveListKey) return moveListPositions;
    moveListKey = key;
    const g = new Chess();
    const list = [{ fen: g.fen(), uci: null, san: null }];
    for (const san of sans) {
      let m = null;
      try { m = g.move(san, { strict: false }); } catch (_) { m = null; }
      if (!m) break;
      list.push({ fen: g.fen(), uci: m.from + m.to + (m.promotion || ''), san: m.san });
    }
    moveListPositions = list;
    return list;
  }

  // ------------------------------------------------------------------ working out the exact position
  function findKing(grid, color) {
    const k = color === 'w' ? 'K' : 'k';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if (grid[r][f] === k) return [f, r];
    return null;
  }

  function attacked(grid, f, r, by) {
    const own = (p) => p && (by === 'w' ? isWhite(p) : !isWhite(p));
    const at = (x, y) => (x >= 0 && x < 8 && y >= 0 && y < 8 ? grid[y][x] : undefined);
    const is = (p, t) => own(p) && p.toLowerCase() === t;
    const pd = by === 'w' ? -1 : 1;
    if (is(at(f - 1, r + pd), 'p') || is(at(f + 1, r + pd), 'p')) return true;
    for (const [dx, dy] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]])
      if (is(at(f + dx, r + dy), 'n')) return true;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      if ((dx || dy) && is(at(f + dx, r + dy), 'k')) return true;
    const rays = (dirs, types) => {
      for (const [dx, dy] of dirs) {
        let x = f + dx, y = r + dy;
        while (x >= 0 && x < 8 && y >= 0 && y < 8) {
          const p = grid[y][x];
          if (p) { if (own(p) && types.includes(p.toLowerCase())) return true; break; }
          x += dx; y += dy;
        }
      }
      return false;
    };
    return rays([[1, 0], [-1, 0], [0, 1], [0, -1]], 'rq') || rays([[1, 1], [1, -1], [-1, 1], [-1, -1]], 'bq');
  }

  // Last-resort guess when neither the move list nor the previous position explains the board.
  function guessFen(state) {
    const g = state.grid;
    const wk = findKing(g, 'w'), bk = findKing(g, 'b');
    if (!wk || !bk) return null;
    for (let f = 0; f < 8; f++) {
      if (g[0][f] && g[0][f].toLowerCase() === 'p') return null;
      if (g[7][f] && g[7][f].toLowerCase() === 'p') return null;
    }
    let stm;
    if (settings.side === 'w' || settings.side === 'b') stm = settings.side;
    else if (state.lastTo) stm = isWhite(g[state.lastTo[1]][state.lastTo[0]]) ? 'b' : 'w';
    else if (gridToPlacement(g) === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') stm = 'w';
    else stm = state.flipped ? 'b' : 'w';

    const them = stm === 'w' ? 'b' : 'w';
    const tk = them === 'w' ? wk : bk;
    if (attacked(g, tk[0], tk[1], stm)) {
      stm = them;
      const k2 = stm === 'w' ? bk : wk;
      if (attacked(g, k2[0], k2[1], stm)) return null;
    }
    let castle = '';
    if (g[0][4] === 'K') { if (g[0][7] === 'R') castle += 'K'; if (g[0][0] === 'R') castle += 'Q'; }
    if (g[7][4] === 'k') { if (g[7][7] === 'r') castle += 'k'; if (g[7][0] === 'r') castle += 'q'; }
    return `${gridToPlacement(g)} ${stm} ${castle || '-'} - 0 1`;
  }

  function resolvePosition(state) {
    const placement = gridToPlacement(state.grid);
    const forced = settings.side === 'w' || settings.side === 'b';

    // 1) Replay the site's move list and find the ply that matches the board (also works when
    //    you click back through the game).
    if (!forced) {
      const sans = readMoveList();
      if (sans.length) {
        const list = replayMoves(sans);
        for (let i = list.length - 1; i >= 0; i--) {
          if (placementOf(list[i].fen) === placement) {
            return {
              fen: list[i].fen,
              prevFen: i > 0 ? list[i - 1].fen : null,
              lastUci: list[i].uci,
              lastSan: list[i].san,
              exact: true,
              source: 'move list'
            };
          }
        }
      }
    }

    // 2) One legal move from the last position we were sure about.
    if (!forced && lastExactFen) {
      if (placementOf(lastExactFen) === placement) {
        return { fen: lastExactFen, prevFen: pos && pos.prevFen, lastUci: pos && pos.lastUci, lastSan: pos && pos.lastSan, exact: true, source: 'tracked' };
      }
      try {
        const g = new Chess(lastExactFen);
        for (const m of g.moves({ verbose: true })) {
          g.move(m);
          const f = g.fen();
          g.undo();
          if (placementOf(f) === placement) {
            return { fen: f, prevFen: lastExactFen, lastUci: m.from + m.to + (m.promotion || ''), lastSan: m.san, exact: true, source: 'tracked' };
          }
        }
      } catch (_) {}
    }

    // 3) Starting position
    if (!forced && placement === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') {
      return { fen: new Chess().fen(), prevFen: null, lastUci: null, lastSan: null, exact: true, source: 'start' };
    }

    // 4) Best guess from the board alone
    const fen = guessFen(state);
    if (!fen) return null;
    try { new Chess(fen); } catch (_) { return null; } // chess.js rejects impossible positions
    return { fen, prevFen: null, lastUci: null, lastSan: null, exact: false, source: 'board' };
  }

  // ------------------------------------------------------------------ overlay (eval bar) + in-board arrow layer
  const overlay = document.createElement('div');
  overlay.id = 'sfa-overlay';
  overlay.innerHTML = '<div class="sfa-evalbar"><div class="sfa-evalfill"></div><span class="sfa-evaltext"></span></div>';
  document.documentElement.appendChild(overlay);
  const evalBar = overlay.querySelector('.sfa-evalbar');
  const evalFill = overlay.querySelector('.sfa-evalfill');
  const evalText = overlay.querySelector('.sfa-evaltext');

  // Arrows and grade icons are drawn INSIDE the board element, so they scroll with it and
  // never float over the site's menus, dialogs or popups.
  const SVGNS = 'http://www.w3.org/2000/svg';
  const boardSvg = document.createElementNS(SVGNS, 'svg');
  boardSvg.setAttribute('class', 'sfa-boardsvg');
  boardSvg.setAttribute('viewBox', '0 0 800 800');
  boardSvg.setAttribute('preserveAspectRatio', 'none');
  boardSvg.innerHTML =
    '<defs><filter id="sfa-shadow" x="-20%" y="-20%" width="140%" height="140%">' +
    '<feDropShadow dx="0" dy="2.5" stdDeviation="2.5" flood-color="#000" flood-opacity="0.32"/></filter>' +
    '<filter id="sfa-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter></defs>' +
    '<g class="sfa-arrows"></g><g class="sfa-icons"></g>';
  const arrowLayer = boardSvg.querySelector('.sfa-arrows');
  const iconLayer = boardSvg.querySelector('.sfa-icons');
  let arrowSig = '';
  let arrowKeys = new Set();
  let lastIconKey = '';
  function ensureBoardSvg() {
    if (!boardEl) return false;
    if (boardSvg.parentNode !== boardEl || boardEl.lastElementChild !== boardSvg) {
      try { boardEl.appendChild(boardSvg); } catch (_) { return false; }
    }
    return true;
  }

  // Square highlights go INSIDE the board, underneath the pieces, so the piece itself stays crisp.
  const hintLayer = document.createElement('div');
  hintLayer.className = 'sfa-hints';
  let lastHintKey = '';

  function ensureHintLayer() {
    if (!boardEl) return false;
    if (hintLayer.parentNode !== boardEl) {
      try { boardEl.insertBefore(hintLayer, boardEl.firstChild); } catch (_) { return false; }
      lastHintKey = '';
    }
    return true;
  }

  function squareBox(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = +sq[1] - 1;
    return { left: (flipped ? 7 - f : f) * 12.5, top: (flipped ? r : 7 - r) * 12.5 };
  }

  function renderHints(move, threatMove) {
    const key = (move || '') + '|' + (threatMove || '') + '|' + flipped;
    if (key === lastHintKey && hintLayer.parentNode === boardEl) return;
    if (!ensureHintLayer()) return;
    lastHintKey = key;
    let html = '';
    if (threatMove) {
      const t = squareBox(threatMove.slice(2, 4));
      html += `<div class="sfa-sq sfa-sq-threat" style="left:${t.left}%;top:${t.top}%"><i class="sfa-warn"></i></div>`;
    }
    if (move) {
      const a = squareBox(move.slice(0, 2));
      const b = squareBox(move.slice(2, 4));
      html +=
        `<div class="sfa-sq sfa-sq-from" style="left:${a.left}%;top:${a.top}%"><i class="sfa-glow"></i><i class="sfa-corners"></i></div>` +
        `<div class="sfa-sq sfa-sq-to" style="left:${b.left}%;top:${b.top}%"><i class="sfa-ripple"></i><i class="sfa-ripple sfa-r2"></i><i class="sfa-dot"></i></div>`;
    }
    hintLayer.innerHTML = html;
  }

  // ------------------------------------------------------------------ panel
  const ICON_ENGINE =
    '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M3 20h18v2H3zM5 17l4-6 4 3 5-8 2 1.3-6.2 9.7-4-3L6.7 18z"/></svg>';
  const panel = document.createElement('div');
  panel.id = 'sfa-panel';
  panel.innerHTML = `
    <div class="sfa-head">
      <span class="sfa-brand">${ICON_ENGINE}<span>Analysis</span></span>
      <span class="sfa-headscore">…</span>
      <button class="sfa-btn sfa-collapse" title="Collapse">–</button>
    </div>
    <div class="sfa-body">
      <div class="sfa-meta"></div>
      <div class="sfa-grade"></div>
      <div class="sfa-lines"></div>
      <div class="sfa-threat"></div>
      <div class="sfa-opening"></div>
      <div class="sfa-foot"></div>
    </div>`;
  document.documentElement.appendChild(panel);
  const $p = (s) => panel.querySelector(s);

  // hover a line to see its moves as numbered arrows
  $p('.sfa-lines').addEventListener('mouseover', (e) => {
    const l = e.target.closest('[data-k]');
    const k = l ? +l.dataset.k : 0;
    if (k !== preview) { preview = k; scheduleRender(); }
  });
  $p('.sfa-lines').addEventListener('mouseleave', () => { if (preview) { preview = 0; scheduleRender(); } });

  $p('.sfa-collapse').addEventListener('click', () => {
    panelCollapsed = !panelCollapsed;
    chrome.storage.local.set({ panelCollapsed });
    scheduleRender();
  });

  // dragging
  (() => {
    let drag = null;
    $p('.sfa-head').addEventListener('pointerdown', (e) => {
      if (e.target.closest('.sfa-btn')) return;
      const r = panel.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      panel.setPointerCapture(e.pointerId);
      panel.classList.add('sfa-dragging');
    });
    panel.addEventListener('pointermove', (e) => {
      if (!drag) return;
      panelPos = { x: e.clientX - drag.dx, y: e.clientY - drag.dy };
      placePanel();
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      panel.classList.remove('sfa-dragging');
      chrome.storage.local.set({ panelPos });
    };
    panel.addEventListener('pointerup', end);
    panel.addEventListener('pointercancel', end);
    $p('.sfa-head').addEventListener('dblclick', () => {
      panelPos = null;
      chrome.storage.local.set({ panelPos: null });
      placePanel();
    });
  })();

  function placePanel() {
    const w = panel.offsetWidth || 320, h = panel.offsetHeight || 200;
    let x, y;
    if (panelPos) {
      x = panelPos.x; y = panelPos.y;
    } else if (boardEl) {
      const r = boardEl.getBoundingClientRect();
      // Prefer the free space left of the board (Chess.com's move list lives on the right);
      // otherwise sit to the right; otherwise tuck into the bottom-right corner.
      if (r.left - w - 44 >= 150) { x = r.left - w - 44; y = r.top; }
      else if (r.right + 30 + w <= innerWidth - 8) { x = r.right + 30; y = r.top; }
      else { x = innerWidth - w - 16; y = innerHeight - h - 16; }
    } else {
      x = innerWidth - w - 16; y = 80;
    }
    x = Math.max(4, Math.min(innerWidth - w - 4, x));
    y = Math.max(4, Math.min(innerHeight - Math.min(h, 60), y));
    panel.style.left = x + 'px';
    panel.style.top = y + 'px';
  }

  // ------------------------------------------------------------------ geometry + svg
  function positionOverlay() {
    const visible = settings.enabled && boardEl && document.contains(boardEl);
    const r = visible ? boardEl.getBoundingClientRect() : null;
    if (!r || r.width < 50) {
      overlay.style.display = 'none';
      panel.style.display = 'none';
      hintLayer.style.display = 'none';
      boardSvg.style.display = 'none';
      return;
    }
    hintLayer.style.display = '';
    boardSvg.style.display = '';
    overlay.style.display = 'block';
    overlay.style.left = r.left + 'px';
    overlay.style.top = r.top + 'px';
    overlay.style.width = r.width + 'px';
    overlay.style.height = r.height + 'px';
    panel.style.display = settings.panel ? 'block' : 'none';
    if (settings.panel) placePanel();
  }
  (function loop() {
    positionOverlay();
    requestAnimationFrame(loop);
  })();

  function squareCenter(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = +sq[1] - 1;
    return [(flipped ? 7 - f : f) * 100 + 50, (flipped ? r : 7 - r) * 100 + 50];
  }

  const P = (pt) => pt[0].toFixed(1) + ',' + pt[1].toFixed(1);

  // One solid shape (shaft + head joined), like Chess.com's arrows. Knight moves bend into an L.
  function arrowGeom(move, width) {
    const from = move.slice(0, 2), to = move.slice(2, 4);
    const A = squareCenter(from), B = squareCenter(to);
    const df = Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0]));
    const dr = Math.abs(+from[1] - +to[1]);
    const knight = (df === 1 && dr === 2) || (df === 2 && dr === 1);
    const headLen = width * 2.15, headHalf = width * 1.5, half = width / 2;
    const pts = knight ? [A, Math.abs(B[0] - A[0]) > Math.abs(B[1] - A[1]) ? [B[0], A[1]] : [A[0], B[1]], B] : [A, B];
    const L = pts[pts.length - 2];
    const ll = Math.hypot(B[0] - L[0], B[1] - L[1]) || 1;
    const u = [(B[0] - L[0]) / ll, (B[1] - L[1]) / ll], n = [-u[1], u[0]];
    const tip = [B[0] - u[0] * 8, B[1] - u[1] * 8];
    const base = [tip[0] - u[0] * headLen, tip[1] - u[1] * headLen];
    const F = pts[1], fl = Math.hypot(F[0] - A[0], F[1] - A[1]) || 1;
    const v = [(F[0] - A[0]) / fl, (F[1] - A[1]) / fl], vn = [-v[1], v[0]];
    const tail = [A[0] + v[0] * 24, A[1] + v[1] * 24];
    const head = [[base[0] + n[0] * headHalf, base[1] + n[1] * headHalf], tip, [base[0] - n[0] * headHalf, base[1] - n[1] * headHalf]];
    let outline;
    if (!knight) {
      outline = [[tail[0] + n[0] * half, tail[1] + n[1] * half], [base[0] + n[0] * half, base[1] + n[1] * half], head[0], head[1], head[2],
        [base[0] - n[0] * half, base[1] - n[1] * half], [tail[0] - n[0] * half, tail[1] - n[1] * half]];
    } else {
      const C = pts[1];
      outline = [[tail[0] + vn[0] * half, tail[1] + vn[1] * half], [C[0] + vn[0] * half + n[0] * half, C[1] + vn[1] * half + n[1] * half],
        [base[0] + n[0] * half, base[1] + n[1] * half], head[0], head[1], head[2], [base[0] - n[0] * half, base[1] - n[1] * half],
        [C[0] - vn[0] * half - n[0] * half, C[1] - vn[1] * half - n[1] * half], [tail[0] - vn[0] * half, tail[1] - vn[1] * half]];
    }
    return { outline, tail, base, head, knight, corner: pts[1], mid: knight ? pts[1] : [(tail[0] + base[0]) / 2, (tail[1] + base[1]) / 2] };
  }

  // ---- shared arrow look: gradient body, dark rim, light inner edge, glow + shine sweep on the best arrow
  const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const mixHex = (h, to, t) => { const a = hexRgb(h), b = hexRgb(to); return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  let fxSeq = 0;
  function arrowPaint(color, from, to, shine) {
    const id = 'fxg' + (++fxSeq);
    const light = mixHex(color, '#ffffff', 0.28), dark = mixHex(color, '#000000', 0.12);
    const sweep = shine
      ? `<stop offset="0" stop-color="${light}" stop-opacity="0"><animate attributeName="offset" values="-0.3;1.1" dur="2.4s" repeatCount="indefinite"/></stop>` +
        `<stop offset="0" stop-color="#ffffff" stop-opacity=".55"><animate attributeName="offset" values="-0.15;1.25" dur="2.4s" repeatCount="indefinite"/></stop>` +
        `<stop offset="0" stop-color="${light}" stop-opacity="0"><animate attributeName="offset" values="0;1.4" dur="2.4s" repeatCount="indefinite"/></stop>`
      : '';
    const grad = `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${from[0].toFixed(1)}" y1="${from[1].toFixed(1)}" x2="${to[0].toFixed(1)}" y2="${to[1].toFixed(1)}">` +
      `<stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${light}"/></linearGradient>`;
    const gradS = shine ? `<linearGradient id="${id}s" gradientUnits="userSpaceOnUse" x1="${from[0].toFixed(1)}" y1="${from[1].toFixed(1)}" x2="${to[0].toFixed(1)}" y2="${to[1].toFixed(1)}">${sweep}</linearGradient>` : '';
    return { defs: grad + gradS, fill: `url(#${id})`, shineFill: shine ? `url(#${id}s)` : null, rim: mixHex(color, '#000000', 0.38), edge: mixHex(color, '#ffffff', 0.55) };
  }

  // a = { uci, color, opacity, width, dashed, num, cls, glow }
  function arrowSvg(a, keep) {
    const w = a.width || 16;
    const g = arrowGeom(a.uci, w);
    const cls = 'sfa-arrow' + (a.cls ? ' ' + a.cls : '') + (keep ? ' sfa-keep' : '');
    const origin = `transform-origin:${g.tail[0].toFixed(1)}px ${g.tail[1].toFixed(1)}px`;
    const paint = arrowPaint(a.color, g.tail, g.head[1], !!a.glow);
    let body = `<defs>${paint.defs}</defs>`;
    if (a.dashed) {
      const shaft = [g.tail].concat(g.knight ? [g.corner] : []).concat([g.base]).map(P).join(' ');
      const dash = `stroke-dasharray="${(w * 1.25).toFixed(1)} ${(w * 1.05).toFixed(1)}"`;
      body +=
        `<polyline points="${shaft}" fill="none" stroke="${paint.rim}" stroke-width="${w + 3}" stroke-linecap="round" stroke-linejoin="round" ${dash} class="sfa-dash"/>` +
        `<polyline points="${shaft}" fill="none" stroke="${paint.fill}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${dash} class="sfa-dash"/>` +
        `<polygon points="${g.head.map(P).join(' ')}" fill="${paint.fill}" stroke="${paint.rim}" stroke-width="2.5" stroke-linejoin="round"/>`;
    } else {
      const pts = g.outline.map(P).join(' ');
      if (a.glow) body += `<polygon class="sfa-aglow" points="${pts}" fill="${a.color}" filter="url(#sfa-glow)"/>`;
      body +=
        `<polygon points="${pts}" fill="${paint.fill}" stroke="${paint.rim}" stroke-width="3" stroke-linejoin="round"/>` +
        `<polygon points="${pts}" fill="none" stroke="${paint.edge}" stroke-opacity=".5" stroke-width="1.2" stroke-linejoin="round"/>`;
      if (paint.shineFill) body += `<polygon points="${pts}" fill="${paint.shineFill}"/>`;
    }
    if (a.num) {
      const c = g.mid;
      body +=
        `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="15" fill="#262522" stroke="${a.color}" stroke-width="3.5"/>` +
        `<text x="${c[0].toFixed(1)}" y="${(c[1] + 6.2).toFixed(1)}" text-anchor="middle" font-size="18" font-weight="900" fill="#fff" ` +
        `font-family="-apple-system,'Segoe UI',Roboto,sans-serif">${a.num}</text>`;
    }
    return `<g class="${cls}" opacity="${a.opacity === undefined ? 0.8 : a.opacity}" style="${origin}" filter="url(#sfa-shadow)">${body}</g>`;
  }

  // Only re-draw when the set of arrows changes; arrows that stay keep still (no re-animation).
  function setArrows(list) {
    if (!ensureBoardSvg()) return;
    const keys = list.map((a) => [a.uci, a.color, a.dashed ? 1 : 0, a.num || '', a.glow ? 1 : 0].join(':'));
    const sig = keys.join('|') + '#' + list.map((a) => a.opacity + '/' + a.width).join(',') + (flipped ? 'F' : '');
    if (sig === arrowSig) return;
    arrowSig = sig;
    let html = '';
    list.forEach((a, i) => { html += arrowSvg(a, arrowKeys.has(keys[i])); });
    arrowKeys = new Set(keys);
    arrowLayer.innerHTML = html;
  }

  function setIcon(square, grade) {
    if (!ensureBoardSvg()) return;
    const key = square && grade ? square + grade + (flipped ? 'F' : '') : '';
    if (key === lastIconKey) return;
    lastIconKey = key;
    if (!key) { iconLayer.innerHTML = ''; return; }
    const [cx, cy] = squareCenter(square);
    const x = Math.min(cx + 36, 778), y = Math.max(cy - 36, 22);
    const gc = GRADES[grade].color;
    let burst = `<circle class="sfa-burst" cx="${x}" cy="${y}" r="21" fill="none" stroke="${gc}" stroke-width="4" style="transform-origin:${x}px ${y}px"/>`;
    if (grade === 'brilliant' || grade === 'great' || grade === 'best') {
      for (let i = 0; i < 8; i++) {
        const t = (i / 8) * Math.PI * 2, c = Math.cos(t), s2 = Math.sin(t);
        burst += `<line class="sfa-ray" x1="${(x + c * 26).toFixed(1)}" y1="${(y + s2 * 26).toFixed(1)}" x2="${(x + c * 36).toFixed(1)}" y2="${(y + s2 * 36).toFixed(1)}" stroke="${gc}" stroke-width="4" stroke-linecap="round" style="transform-origin:${x}px ${y}px"/>`;
      }
    }
    iconLayer.innerHTML = `<g>${burst}</g><g class="sfa-grade-icon" style="transform-origin:${x}px ${y}px">${G.iconInner(grade, x, y, 21)}</g>`;
  }

  // Numbered arrows for the first moves of a line (while hovering it in the panel)
  function pvArrows(pv, color) {
    return (pv || []).slice(0, 4).map((u, i) => ({
      uci: u, color: i % 2 ? ARROW.reply : color, opacity: i ? 0.78 : 0.9, width: i ? 12 : 16, num: i + 1, dashed: i % 2 === 1
    })).reverse();
  }

  // ------------------------------------------------------------------ move grading (Chess.com labels)
  function gradeLastMove() {
    if (!settings.grade || !pos || !pos.prevFen || !pos.lastUci) return null;
    const before = evalCache.get(fenKey(pos.prevFen));
    const nowLine = lines[1];
    if (!before || before.depth < 8 || !nowLine || nowLine.depth < 8) return null;
    const mover = pos.prevFen.split(' ')[1];
    const r = G.classify({
      fenBefore: pos.prevFen,
      fenAfter: pos.fen,
      uci: pos.lastUci,
      mover,
      before: { cp: before.whiteCp, mate: before.whiteMate, best: before.best, second: before.second || null },
      after: whiteScore(nowLine, pos.stm),
      prevGrade: gradeCache.get(fenKey(pos.prevFen)) || null,
      ply: pos.ply
    });
    gradeCache.set(fenKey(pos.fen), r.grade);
    if (gradeCache.size > 3000) gradeCache.delete(gradeCache.keys().next().value);
    let bestSan = null;
    if (!G.GOOD.has(r.grade) && before.best && before.best !== pos.lastUci) bestSan = pvToSan(pos.prevFen, [before.best], 1)[0] || before.best;
    const op = r.grade === 'book' && globalThis.SFA_opening ? globalThis.SFA_opening(pos.fen) : null;
    return { grade: r.grade, loss: r.loss, bestSan, mover, opening: op };
  }

  // ------------------------------------------------------------------ render
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      render();
    });
  }

  function formatPv(fen, sans) {
    const parts = fen.split(' ');
    let moveNo = +parts[5] || 1;
    let white = parts[1] === 'w';
    let out = '';
    sans.forEach((s, i) => {
      if (white) out += `<span class="sfa-num">${moveNo}.</span>`;
      else if (i === 0) out += `<span class="sfa-num">${moveNo}...</span>`;
      out += `<span class="sfa-san${i === 0 ? ' sfa-first' : ''}">${G.figurine(esc(s), white ? 'w' : 'b')}</span> `;
      if (!white) moveNo++;
      white = !white;
    });
    return out;
  }

  function scoreChip(sc) {
    const whiteAhead = sc.mate !== null ? sc.mate > 0 : (sc.cp || 0) >= 0;
    return `<span class="sfa-chip ${whiteAhead ? 'sfa-chip-w' : 'sfa-chip-b'}">${formatScore(sc)}</span>`;
  }

  function gradeCard(graded, san) {
    const g = GRADES[graded.grade];
    const sub = graded.bestSan
      ? `<div class="sfa-gsub">Best was <b class="sfa-bestmv">${G.figurine(esc(graded.bestSan), graded.mover)}</b></div>`
      : graded.opening ? `<div class="sfa-gsub">${esc(graded.opening.name)}</div>` : '';
    return (
      `<div class="sfa-gcard" style="--gc:${g.color}">${G.iconSvg(graded.grade, 30)}` +
      `<div class="sfa-gtxt"><div class="sfa-gmain"><b>${G.figurine(esc(san || ''), graded.mover)}</b> <span style="color:${g.color}">${g.text}</span></div>${sub}</div></div>`
    );
  }

  function render() {
    if (!settings.enabled || !pos) {
      setArrows([]);
      setIcon(null, null);
      renderHints(null, null);
      evalBar.style.display = 'none';
      return;
    }
    if (pos.over) return renderGameOver();
    const stm = pos.stm;
    const myColor = flipped ? 'b' : 'w';
    const hidden = settings.reveal === 'hint' && !hintShown;
    const hideArrows = (settings.myTurnOnly && stm !== myColor) || hidden;
    const graded = gradeLastMove();
    const best = lines[1];

    // arrows
    const list = [];
    if (!hideArrows && preview && lines[preview]) {
      list.push(...pvArrows(lines[preview].pv, ARROW.lines[preview - 1] || ARROW.lines[2]));
    } else if (!hideArrows) {
      if (settings.threat && threat && threat.pv[0]) {
        list.push({ uci: threat.pv[0], color: ARROW.threat, opacity: 0.8, width: 13, dashed: true, cls: 'sfa-arrow-threat' });
      }
      const n = settings.multipv || 1;
      for (let k = n; k >= 2; k--) {
        const l = lines[k];
        if (l && l.pv[0] && (!best || l.pv[0] !== best.pv[0])) list.push({ uci: l.pv[0], color: ARROW.lines[k - 1] || ARROW.lines[2], opacity: 0.72, width: 13 });
      }
      if (settings.followup && best && best.pv[1]) list.push({ uci: best.pv[1], color: ARROW.reply, opacity: 0.55, width: 10, dashed: true });
      if (best && best.pv[0]) list.push({ uci: best.pv[0], color: ARROW.lines[0], opacity: 0.9, width: 18, cls: 'sfa-arrow-best', glow: true });
    }
    setArrows(list);
    setIcon(graded && pos.lastUci ? pos.lastUci.slice(2, 4) : null, graded ? graded.grade : null);
    renderHints(
      !hideArrows && !preview && settings.highlight && best ? best.pv[0] : null,
      !hideArrows && !preview && settings.highlight && settings.threat && threat ? threat.pv[0] : null
    );

    // eval bar
    if (settings.evalBar && best) {
      const sc = whiteScore(best, stm);
      const w = winPct(sc.cp || 0, sc.mate, true);
      evalBar.style.display = 'block';
      evalBar.classList.toggle('sfa-flip', flipped);
      evalFill.style.height = w + '%';
      evalText.textContent = sc.mate !== null ? 'M' + Math.abs(sc.mate) : Math.abs((sc.cp || 0) / 100).toFixed(1);
      const whiteAhead = sc.mate !== null ? sc.mate > 0 : (sc.cp || 0) >= 0;
      evalText.className = 'sfa-evaltext ' + (whiteAhead !== flipped ? 'sfa-at-bottom' : 'sfa-at-top');
      evalText.classList.toggle('sfa-on-white', whiteAhead);
    } else {
      evalBar.style.display = 'none';
    }

    // panel
    if (!settings.panel) return;
    panel.classList.toggle('sfa-collapsed', panelCollapsed);
    $p('.sfa-collapse').textContent = panelCollapsed ? '+' : '–';
    const head = $p('.sfa-headscore');
    if (best) {
      const sc = whiteScore(best, stm);
      const whiteAhead = sc.mate !== null ? sc.mate > 0 : (sc.cp || 0) >= 0;
      head.textContent = formatScore(sc);
      head.className = 'sfa-headscore ' + (whiteAhead ? 'sfa-chip-w' : 'sfa-chip-b');
    } else {
      head.textContent = '…';
      head.className = 'sfa-headscore';
    }

    // keep showing the last opening reached, like Chess.com does once a game leaves theory
    let op = globalThis.SFA_opening ? globalThis.SFA_opening(pos.fen) : null;
    if (op) lastOpening = { op, ply: pos.ply };
    else if (lastOpening && pos.ply >= lastOpening.ply && pos.ply - lastOpening.ply < 60) op = lastOpening.op;
    else lastOpening = null;
    const depthTxt = best ? `Depth ${best.depth}` : 'Thinking';
    const nps = best && best.nps ? `${best.nps >= 1e6 ? (best.nps / 1e6).toFixed(1) + 'M' : Math.round(best.nps / 1000) + 'k'} n/s` : '';
    $p('.sfa-meta').innerHTML =
      `<span class="sfa-turn"><i class="sfa-turn-dot sfa-turn-${stm}"></i>${stm === 'w' ? 'White' : 'Black'} to move</span>` +
      `<span class="sfa-depth">${searchDone ? '' : '<i class="sfa-spin"></i>'}${depthTxt}${nps ? ' · ' + nps : ''}</span>`;
    const opEl = $p('.sfa-opening');
    if (op) { opEl.style.display = 'flex'; opEl.innerHTML = `${G.iconSvg('book', 16)}<span><b>${esc(op.eco)}</b> ${esc(op.name)}</span>`; }
    else opEl.style.display = 'none';

    if (graded) {
      $p('.sfa-grade').style.display = 'block';
      $p('.sfa-grade').innerHTML = gradeCard(graded, pos.lastSan);
    } else {
      $p('.sfa-grade').style.display = 'none';
    }

    let rows = '';
    const n = settings.multipv || 1;
    for (let k = 1; k <= n; k++) {
      const l = lines[k];
      if (!l) continue;
      rows +=
        `<div class="sfa-line${preview === k ? ' sfa-hov' : ''}" data-k="${k}"><i class="sfa-swatch" style="background:${ARROW.lines[k - 1]}"></i>` +
        scoreChip(whiteScore(l, stm)) +
        `<span class="sfa-pv">${formatPv(pos.fen, l.san)}</span></div>`;
    }
    if (hidden) rows = `<div class="sfa-wait">Hint mode: press <b>H</b> to show the best move.</div>`;
    else if (hideArrows) rows = `<div class="sfa-wait">Opponent to move. Arrows show on your turn.</div>` + rows;
    $p('.sfa-lines').innerHTML = rows || '<div class="sfa-wait"><i class="sfa-spin"></i>Analyzing…</div>';

    if (settings.threat && threat && threat.san && threat.san.length) {
      $p('.sfa-threat').style.display = 'flex';
      const tc = stm === 'w' ? 'b' : 'w';
      $p('.sfa-threat').innerHTML =
        `<span class="sfa-tag">Threat</span><span class="sfa-pv">${threat.san.slice(0, 4).map((x, i) => G.figurine(esc(x), i % 2 ? stm : tc)).join(' ')}</span>`;
    } else {
      $p('.sfa-threat').style.display = 'none';
    }

    $p('.sfa-foot').textContent = (engineLabel || 'Stockfish 19') + (pos.exact ? '' : ' · position guessed from board');
  }

  function renderGameOver() {
    setArrows([]);
    renderHints(null, null);
    const winner = pos.over === 'checkmate' ? (pos.stm === 'w' ? 'b' : 'w') : null;
    // the mating move is the best move there is
    const mateGrade = pos.over === 'checkmate' && pos.lastUci && settings.grade
      ? { grade: 'best', bestSan: null, mover: winner, opening: null } : null;
    setIcon(mateGrade ? pos.lastUci.slice(2, 4) : null, mateGrade ? 'best' : null);
    if (settings.evalBar) {
      evalBar.style.display = 'block';
      evalBar.classList.toggle('sfa-flip', flipped);
      evalFill.style.height = winner === 'w' ? '100%' : winner === 'b' ? '0%' : '50%';
      evalText.textContent = winner ? (winner === 'w' ? '1-0' : '0-1') : '½';
      evalText.className = 'sfa-evaltext ' + ((winner !== 'b') !== flipped ? 'sfa-at-bottom' : 'sfa-at-top');
      evalText.classList.toggle('sfa-on-white', winner !== 'b');
    } else {
      evalBar.style.display = 'none';
    }
    if (!settings.panel) return;
    panel.classList.toggle('sfa-collapsed', panelCollapsed);
    $p('.sfa-collapse').textContent = panelCollapsed ? '+' : '–';
    const head = $p('.sfa-headscore');
    head.textContent = winner ? (winner === 'w' ? '1-0' : '0-1') : '½-½';
    head.className = 'sfa-headscore ' + (winner === 'b' ? 'sfa-chip-b' : 'sfa-chip-w');
    $p('.sfa-meta').innerHTML = '';
    $p('.sfa-opening').style.display = 'none';
    const text =
      pos.over === 'checkmate'
        ? `${winner === 'w' ? 'White' : 'Black'} wins by checkmate`
        : pos.over === 'stalemate' ? 'Draw by stalemate' : 'Draw by insufficient material';
    $p('.sfa-lines').innerHTML =
      `<div class="sfa-over"><div class="sfa-over-t">${winner ? (winner === 'w' ? 'White' : 'Black') + ' won' : 'Draw'}</div><div class="sfa-over-s">${text}</div></div>`;
    $p('.sfa-threat').style.display = 'none';
    if (mateGrade && pos.lastSan) {
      $p('.sfa-grade').style.display = 'block';
      $p('.sfa-grade').innerHTML = gradeCard(mateGrade, pos.lastSan);
    } else $p('.sfa-grade').style.display = 'none';
    $p('.sfa-foot').textContent = engineLabel || 'Stockfish 19';
  }

  // ------------------------------------------------------------------ engine messages
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !pos || msg.reqId !== reqId || msg.fen !== pos.fen) return;
    if (msg.engine) engineLabel = msg.engine;

    if (msg.type === 'engine-info') {
      const l = { depth: msg.depth, cp: msg.cp, mate: msg.mate, pv: msg.pv, nps: msg.nps };
      l.san = pvToSan(pos.fen, msg.pv, 10);
      lines[msg.multipv] = l;
      if (msg.multipv === 1) {
        const sc = whiteScore(l, pos.stm);
        const key = fenKey(pos.fen);
        const old = evalCache.get(key);
        if (!old || old.depth <= l.depth) {
          evalCache.set(key, { depth: l.depth, whiteCp: sc.cp || 0, whiteMate: sc.mate, best: l.pv[0], second: old && old.depth === l.depth ? old.second : null });
          if (evalCache.size > 3000) evalCache.delete(evalCache.keys().next().value);
        }
      } else if (msg.multipv === 2) {
        const e = evalCache.get(fenKey(pos.fen));
        if (e && Math.abs(e.depth - l.depth) <= 1) e.second = whiteScore(l, pos.stm);
      }
      scheduleRender();
    } else if (msg.type === 'engine-threat') {
      threat = { depth: msg.depth, cp: msg.cp, mate: msg.mate, pv: msg.pv };
      try {
        const parts = pos.fen.split(' ');
        parts[1] = parts[1] === 'w' ? 'b' : 'w';
        parts[3] = '-';
        threat.san = pvToSan(parts.join(' '), msg.pv, 4);
      } catch (_) { threat.san = []; }
      scheduleRender();
    } else if (msg.type === 'engine-done') {
      searchDone = true;
      scheduleRender();
    }
  });

  // ------------------------------------------------------------------ main loop
  function threatFenFor(fen) {
    try {
      const g = new Chess(fen);
      if (g.inCheck()) return null; // can't "pass" while in check
      const parts = fen.split(' ');
      parts[1] = parts[1] === 'w' ? 'b' : 'w';
      parts[3] = '-';
      const tf = parts.join(' ');
      new Chess(tf);
      return tf;
    } catch (_) {
      return null;
    }
  }

  function refresh(force) {
    if (!settings.enabled) {
      if (pos) chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {});
      pos = null;
      lines = {};
      threat = null;
      scheduleRender();
      return;
    }
    const allowed = pageAllowed();
    if (!allowed) {
      if (!paused) {
        paused = true;
        chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {});
        pos = null;
        lines = {};
        threat = null;
        scheduleRender();
      }
      showPaused(true);
      return;
    }
    if (paused) { paused = false; showPaused(false); force = true; }
    const board = findBoard();
    boardEl = board;
    if (!board) return;

    const state = SITE === 'lichess' ? readLichess(board) : readChessCom(board);
    if (!state) return;
    flipped = state.flipped;
    const sig = gridToPlacement(state.grid) + (state.flipped ? 'F' : '') + (state.lastTo ? state.lastTo.join('') : '');
    if (sig === lastSig && pos && !force) return; // nothing moved: skip move-list parsing and replay
    lastSig = sig;

    const next = resolvePosition(state);
    if (!next) return;
    if (pos && next.fen === pos.fen && !force) return;

    next.stm = next.fen.split(' ')[1];
    { const f = next.fen.split(' '); next.ply = ((+f[5] || 1) - 1) * 2 + (f[1] === 'b' ? 1 : 0); }
    if (next.exact) lastExactFen = next.fen;
    try {
      const g = new Chess(next.fen);
      if (g.isCheckmate()) next.over = 'checkmate';
      else if (g.isStalemate()) next.over = 'stalemate';
      else if (g.isInsufficientMaterial()) next.over = 'draw';
    } catch (_) {}
    pos = next;
    hintShown = false;
    preview = 0;
    lines = {};
    threat = null;
    searchDone = false;
    reqId++;
    scheduleRender();
    if (pos.over) {
      chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {});
      return;
    }

    chrome.runtime
      .sendMessage({
        type: 'analyze',
        reqId,
        fen: pos.fen,
        threatFen: settings.threat ? threatFenFor(pos.fen) : null,
        engine: settings.engine,
        mode: settings.mode,
        depth: settings.depth,
        seconds: settings.seconds,
        multipv: settings.multipv,
        hash: settings.engine === 'full' ? 128 : 32
      })
      .catch(() => {});
  }

  setInterval(() => refresh(false), 200);
})();
