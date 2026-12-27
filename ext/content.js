// Stockfish Arrow v7 — content script
// Reads the board on Chess.com / Lichess, works out the exact position, asks Stockfish for the
// best moves, and draws arrows, square highlights and a side dock with the evaluation.

(() => {
  'use strict';
  // Guard against running twice on one page -- happens if "Activate on this page" is used on a
  // site that's already auto-matched, or clicked more than once.
  if (window.__sfaInjected) return;
  window.__sfaInjected = true;

  const Chess = globalThis.SFA_Chess;
  const Explain = globalThis.SFA_Explain;
  const Tactics = globalThis.SFA_Tactics;
  const OPENINGS = globalThis.SFA_OPENINGS || {};
  const SITE = location.hostname.includes('lichess') ? 'lichess' : /(^|\.)chess\.com$/.test(location.hostname) ? 'chesscom' : 'generic';
  const HOST = location.hostname;
  // settings that make sense to vary by site (look/feel), not ones that'd be confusing split
  // per-site (enabled, depth, side, etc. stay global)
  const SITE_OVERRIDE_KEYS = ['arrowTheme', 'panelTheme', 'naturalStyle', 'hintMode', 'hintElo', 'bestColor', 'arrowMode'];
  const DEFAULTS = {
    enabled: true, depth: 16, multipv: 1, side: 'auto', showEval: true, explain: true, threats: true, arrowMode: 'both', naturalStyle: 'popular', winVideo: true, clockAwareness: true, blunderGuard: true, opponentScouting: true, moveTiming: true,
    hintMode: 'full', hintElo: 1200, hover: true, trainer: true, sounds: true, speakBlunders: false, reviewDepth: 12, commentary: 'off', commentaryStyle: 'classic',
    arrowTheme: 'neon', panelTheme: 'site', fxComet: true, fxSparkles: true, fxGhost: true, fxOutline: true, fxBoard: true, fxSound: true, fxVol: 70, bestColor: '',
  };
  // ---------------------------------------------------------------- regional opening picker
  // Openings that are genuinely named/credited after a country (its city, region, or a player
  // from there). Keyed by lowercased country name; a few common aliases included.
  const REGION_OPENINGS = {
    england: { name: 'English Opening', eco: 'A10', moves: ['c4', 'e5', 'Nc3', 'Nf6'] },
    france: { name: 'French Defense', eco: 'C00', moves: ['e4', 'e6', 'd4', 'd5'] },
    italy: { name: 'Italian Game', eco: 'C50', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
    spain: { name: 'Ruy Lopez (Spanish Opening)', eco: 'C60', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
    scotland: { name: 'Scotch Game', eco: 'C44', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'] },
    russia: { name: "Petrov's Defense (Russian Game)", eco: 'C42', moves: ['e4', 'e5', 'Nf3', 'Nf6'] },
    netherlands: { name: 'Dutch Defense', eco: 'A80', moves: ['d4', 'f5'] },
    india: { name: "King's Indian Defense", eco: 'E60', moves: ['d4', 'Nf6', 'c4', 'g6'] },
    austria: { name: 'Vienna Game', eco: 'C25', moves: ['e4', 'e5', 'Nc3'] },
    germany: { name: 'Berlin Defense', eco: 'C65', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6'] },
    wales: { name: 'Evans Gambit', eco: 'C51', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4'] },
    hungary: { name: 'Budapest Gambit', eco: 'A51', moves: ['d4', 'Nf6', 'c4', 'e5'] },
    poland: { name: 'Polish Opening (Sokolsky)', eco: 'A00', moves: ['b4'] },
    portugal: { name: 'Portuguese Opening', eco: 'B00', moves: ['e4', 'd5', 'Bb5+'] },
    latvia: { name: 'Latvian Gambit', eco: 'C40', moves: ['e4', 'e5', 'Nf3', 'f5'] },
    denmark: { name: 'Danish Gambit', eco: 'C21', moves: ['e4', 'e5', 'd4', 'exd4', 'c3'] },
    sweden: { name: 'Englund Gambit', eco: 'A40', moves: ['d4', 'e5'] },
    czechia: { name: 'Czech Benoni', eco: 'A56', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e5'] },
    'czech republic': { name: 'Czech Benoni', eco: 'A56', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e5'] },
    slovenia: { name: 'Pirc Defense', eco: 'B07', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6'] },
    switzerland: { name: "Grob's Attack", eco: 'A00', moves: ['g4'] },
    belgium: { name: 'Colle System', eco: 'D05', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'e3'] },
    brazil: { name: 'Trompowsky Attack', eco: 'A45', moves: ['d4', 'Nf6', 'Bg5'] },
    norway: { name: 'Scandinavian Defense', eco: 'B01', moves: ['e4', 'd5'] },
    romania: { name: 'Albin Countergambit', eco: 'D08', moves: ['d4', 'd5', 'c4', 'e5'] },
    'united states': { name: 'Marshall Attack (Ruy Lopez)', eco: 'C89', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'] },
    usa: { name: 'Marshall Attack (Ruy Lopez)', eco: 'C89', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'] },
  };
  // Fallback pool for anywhere not in the list above (including every US state, which has no
  // real named opening) -- a deterministic, honest "fun pick", not a historical claim.
  const OPENING_POOL = [
    { name: 'Sicilian Defense', eco: 'B20', moves: ['e4', 'c5'] },
    { name: 'Caro-Kann Defense', eco: 'B10', moves: ['e4', 'c6'] },
    { name: "Queen's Gambit", eco: 'D06', moves: ['d4', 'd5', 'c4'] },
    { name: 'Nimzo-Indian Defense', eco: 'E20', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
    { name: 'Grünfeld Defense', eco: 'D80', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'] },
    { name: "Alekhine's Defense", eco: 'B02', moves: ['e4', 'Nf6'] },
    { name: "Bird's Opening", eco: 'A02', moves: ['f4'] },
    { name: 'Réti Opening', eco: 'A04', moves: ['Nf3'] },
    { name: "King's Gambit", eco: 'C30', moves: ['e4', 'e5', 'f4'] },
    { name: 'Four Knights Game', eco: 'C47', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'] },
    { name: 'Catalan Opening', eco: 'E00', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3'] },
    { name: 'Nimzo-Larsen Attack', eco: 'A01', moves: ['b3'] },
    { name: "Queen's Indian Defense", eco: 'E12', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'] },
    { name: 'Modern Benoni', eco: 'A56', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5'] },
    { name: 'London System', eco: 'D02', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4'] },
    { name: 'Vienna Gambit', eco: 'C29', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'f4'] },
    { name: 'Center Game', eco: 'C22', moves: ['e4', 'e5', 'd4'] },
    { name: 'Philidor Defense', eco: 'C41', moves: ['e4', 'e5', 'Nf3', 'd6'] },
    { name: 'Elephant Gambit', eco: 'C40', moves: ['e4', 'e5', 'Nf3', 'd5'] },
    { name: "Owen's Defense", eco: 'B00', moves: ['e4', 'b6'] },
  ];
  // the full lichess-org/chess-openings database (~3,300 named openings, real move lists) --
  // lets "Train an Opening" match an exact opening name or ECO code directly, not just a country.
  const ALL_OPENINGS = globalThis.SFA_ALL_OPENINGS || [];
  const ALL_OPENINGS_BY_NAME = {};
  for (const o of ALL_OPENINGS) ALL_OPENINGS_BY_NAME[o.name.toLowerCase()] = o;
  // Chess.com's own ECO-volume categories, for the "Openings" browse page — grouped the way
  // chess.com/openings groups its own library, from the same A-E ECO volumes everyone uses.
  const ECO_VOL_LABEL = { A: 'Flank Openings', B: 'Semi-Open Games', C: 'Open Games', D: 'Closed Games & Semi-Closed Games', E: 'Indian Defenses' };
  // "Main" openings for browsing: the named families (no colon in the name = not a sub-variation),
  // deduped so each family shows once. The full ~3,300-entry list (variations included) stays
  // searchable by name or ECO code even though it isn't all shown in the browse grid.
  const MAIN_OPENINGS = (() => {
    const seen = new Set(), out = [];
    for (const o of ALL_OPENINGS) {
      if (o.name.includes(':') || seen.has(o.name)) continue;
      seen.add(o.name);
      out.push(o);
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    const byVol = { A: [], B: [], C: [], D: [], E: [] };
    for (const o of out) { const v = o.eco[0]; if (byVol[v]) byVol[v].push(o); }
    return byVol;
  })();
  function resolveRegionOpening(region) {
    if (!region) return null;
    const key = region.trim();
    if (!key) return null;
    const lower = key.toLowerCase();
    const direct = ALL_OPENINGS_BY_NAME[lower];
    if (direct) return { kind: 'opening', name: direct.name, eco: direct.eco, moves: direct.moves };
    if (/^[a-e]\d{2}$/i.test(lower)) {
      const hit = ALL_OPENINGS.find((o) => o.eco.toLowerCase() === lower);
      if (hit) return { kind: 'opening', name: hit.name, eco: hit.eco, moves: hit.moves };
    }
    const curated = REGION_OPENINGS[lower];
    if (curated) return { kind: 'country', region: key, ...curated };
    let h = 0;
    for (let i = 0; i < lower.length; i++) h = (h * 31 + lower.charCodeAt(i)) >>> 0;
    const pick = OPENING_POOL[h % OPENING_POOL.length];
    return { kind: 'fun', region: key, ...pick };
  }
  let regionOpening = null;
  chrome.storage.local.get({ sfaRegionOpening: '' }, (l) => { regionOpening = resolveRegionOpening(l.sfaRegionOpening); });
  chrome.storage.onChanged.addListener((c, a) => {
    if (a === 'local' && c.sfaRegionOpening) { regionOpening = resolveRegionOpening(c.sfaRegionOpening.newValue); ecoSig = ''; renderDock(); }
  });

  // Move classifications, coloured like Chess.com's Game Review
  const CLASS_COLOR = { best: '#81b64c', brilliant: '#26c2a3', great: '#749bbf', book: '#a88865' };
  const CLASS_LABEL = { best: 'Best', brilliant: 'Brilliant', great: 'Great', book: 'Book' };
  const STAR = (() => {
    const p = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 3.1 : 7, t = -Math.PI / 2 + (i * Math.PI) / 5;
      p.push((12 + r * Math.cos(t)).toFixed(2) + ',' + (12.6 + r * Math.sin(t)).toFixed(2));
    }
    return p.join(' ');
  })();
  const ICON_TXT = (t, x) => `<text x="${x}" y="16.6" text-anchor="middle" font-size="13" font-weight="900" fill="#fff" font-family="-apple-system,Segoe UI,Arial,sans-serif">${t}</text>`;
  const CLASS_ICON = {
    best: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="${'#81b64c'}"/><polygon points="${STAR}" fill="#fff"/></svg>`,
    brilliant: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#26c2a3"/>${ICON_TXT('!!', 12)}</svg>`,
    great: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#749bbf"/>${ICON_TXT('!', 12)}</svg>`,
    book: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#a88865"/><path fill="#fff" d="M5.5 7.6c2.4-.5 4.4-.1 5.9 1.1v8.2c-1.5-1.1-3.5-1.5-5.9-1V7.6zm13 0c-2.4-.5-4.4-.1-5.9 1.1v8.2c1.5-1.1 3.5-1.5 5.9-1V7.6z"/></svg>`,
  };
  const ARROW_ALT = ['#ffaa00', '#48c1f9']; // 2nd and 3rd lines: Chess.com's orange and blue arrow colours
  const THREAT_COLOR = '#cb3430';
  // neon arrows in other colours: [best, 2nd, 3rd]
  const PALETTES = { ice: ['#38d6ff', '#7aa8ff', '#b8f3ff'], fire: ['#ff6a1a', '#ffc233', '#ff4d6d'], gold: ['#f5c542', '#dfe6ee', '#d98f3e'], toxic: ['#a6ff3d', '#2de0a6', '#f2ff5e'] };
  const isNeon = (t) => t === 'neon' || !!PALETTES[t];
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

  let settings = { ...DEFAULTS };
  let pos = null; // { fen, stm, exact }
  let reqId = 0;
  let lines = {}; // multipv -> { depth, cp, mate, pv }
  let searchDone = false;
  let boardEl = null;
  let flipped = false;
  let openingName = '';
  let engineName = 'Stockfish 19 Lite';
  chrome.storage.local.get({ engineName: '' }, (l) => { if (l.engineName) engineName = l.engineName; });
  chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && c.engineName) engineName = c.engineName.newValue; });

  // ---------------------------------------------------------------- settings
  let siteOverrides = {}, baseSettings = { ...DEFAULTS };
  function applySiteOverride() {
    settings = { ...baseSettings, ...(siteOverrides[HOST] || {}) };
  }
  chrome.storage.sync.get({ ...DEFAULTS, sfaSiteOverrides: {} }, (s) => {
    siteOverrides = s.sfaSiteOverrides || {};
    delete s.sfaSiteOverrides;
    baseSettings = { ...DEFAULTS, ...s };
    applySiteOverride();
    if (globalThis.SFA_SFX) globalThis.SFA_SFX.volume((settings.fxVol ?? 70) / 100);
    refresh(true);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if ('sfaSiteOverrides' in changes) siteOverrides = changes.sfaSiteOverrides.newValue || {};
    for (const k in changes) if (k !== 'sfaSiteOverrides') baseSettings[k] = changes[k].newValue;
    applySiteOverride();
    if ('fxVol' in changes && globalThis.SFA_SFX) globalThis.SFA_SFX.volume((settings.fxVol ?? 70) / 100);
    if ('fxBoard' in changes && settings.fxBoard === false && globalThis.SFA_VFX) globalThis.SFA_VFX.clear();
    const engineChanged = ['depth', 'multipv', 'side', 'enabled'].some((k) => k in changes);
    if ('explain' in changes || 'threats' in changes) explKey = '';
    if (['arrowTheme', 'fxComet', 'fxSparkles', 'fxGhost', 'bestColor', 'hintMode', 'hintElo'].some((k) => k in changes) || 'sfaSiteOverrides' in changes) { arrowSig = ''; lastHintKey = ''; }
    if ('trainer' in changes) trainerCache.fen = '';
    if ('hover' in changes) hoverClear();
    refresh(engineChanged);
    render();
  });

  // Alt+Shift+S toggles the helper on and off
  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && (e.key === 'S' || e.key === 's')) {
      chrome.storage.sync.set({ enabled: !settings.enabled });
    }
    // Alt+Shift+H shows the move when hints come first
    if (e.altKey && e.shiftKey && (e.key === 'H' || e.key === 'h') && pos) reveal();
  });

  // ---------------------------------------------------------------- board reading
  // The main board is the biggest visible one (Chess.com also shows small preview boards).
  function findBoard() {
    if (SITE === 'generic') return findGenericBoard();
    const sel = SITE === 'lichess' ? 'cg-board' : 'wc-chess-board, chess-board, .board';
    let best = null, bestArea = 0;
    for (const b of document.querySelectorAll(sel)) {
      if (SITE === 'chesscom' && !b.querySelector('.piece')) continue;
      const r = b.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width > 120 && area > bestArea) { best = b; bestArea = area; }
    }
    return best;
  }

  // ---------------------------------------------------------------- generic board reader (any other site)
  // Chess.com and Lichess get hand-matched readers above, keyed to their exact markup. Everywhere
  // else, we never know the markup in advance, so instead of a site-specific selector we look for
  // the one thing virtually every chess board shares: a cluster of piece images/elements whose own
  // class, alt text or image URL names the piece ("wp", "white pawn", "bN.svg", a data-piece="bK"
  // attribute, and so on) sitting inside a roughly-square container. If we can't find that signal,
  // we correctly conclude the page has no chess board, rather than guessing from layout alone.
  const PIECE_WORDS = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
  function genericPieceCode(el) {
    const bits = [];
    if (typeof el.className === 'string' && el.className) bits.push(el.className);
    const alt = el.getAttribute && (el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('data-piece') || el.getAttribute('data-figurine'));
    if (alt) bits.push(alt);
    if (el.tagName === 'IMG' && el.src) bits.push(el.src);
    else { const bg = getComputedStyle(el).backgroundImage; if (bg && bg !== 'none') bits.push(bg); }
    const text = bits.join(' ').toLowerCase();
    if (!text) return null;
    // short-code styles first: "wp", "piece-bn", "bK.png", data-piece="wP" -- most sites use one of these
    let m = text.match(/(?:^|[^a-z])([wb])([pnbrqk])(?:[^a-z]|$)/);
    if (m) return m[1] === 'w' ? m[2].toUpperCase() : m[2];
    // spelled-out styles: "white pawn", "pawn-black", "wt_knight", "knight_blk"
    for (const w in PIECE_WORDS) {
      if (!text.includes(w)) continue;
      const white = /\bwhite\b|\bwt\b|\blight\b/.test(text), black = /\bblack\b|\bblk\b|\bdark\b/.test(text);
      if (white && !black) return PIECE_WORDS[w].toUpperCase();
      if (black && !white) return PIECE_WORDS[w];
    }
    return null;
  }
  let genericBoardCache = null, genericScanAt = 0;
  function scanForGenericBoard() {
    const candidates = new Map(); // container element -> Set of matched piece-ish elements
    const seen = new Set();
    for (const el of document.querySelectorAll('img, [class], [style*="background"]')) {
      if (seen.size > 4000) break; // bail out of pathologically large pages rather than hang
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.width > 220 || r.height < 8 || r.height > 220) continue;
      if (!genericPieceCode(el)) continue;
      let p = el.parentElement, hops = 0;
      while (p && hops < 6) {
        const pr = p.getBoundingClientRect();
        if (pr.width > 120 && pr.width < 4000 && Math.abs(pr.width - pr.height) / pr.width < 0.25) {
          if (!candidates.has(p)) candidates.set(p, new Set());
          candidates.get(p).add(el);
        }
        p = p.parentElement; hops++;
      }
    }
    let best = null, bestCount = 0;
    for (const [container, pieces] of candidates) {
      if (pieces.size > bestCount) { best = container; bestCount = pieces.size; }
    }
    return bestCount >= 4 ? best : null;
  }
  function findGenericBoard() {
    if (genericBoardCache && document.contains(genericBoardCache)) {
      const r = genericBoardCache.getBoundingClientRect();
      if (r.width > 120) return genericBoardCache;
    }
    const now = Date.now();
    if (now - genericScanAt < 2500) return genericBoardCache && document.contains(genericBoardCache) ? genericBoardCache : null;
    genericScanAt = now;
    genericBoardCache = scanForGenericBoard();
    return genericBoardCache;
  }
  let prevGenericGrid = null;
  function readGeneric(board) {
    const r = board.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    // Pass 1: read pieces into screen-space rows/columns (sr=0 is the top row on screen, as drawn,
    // whichever way the board is actually facing) -- we don't yet know which side that is.
    const screen = emptyGrid();
    let count = 0;
    for (const el of board.querySelectorAll('img, [class], [style*="background"]')) {
      const code = genericPieceCode(el);
      if (!code) continue;
      const er = el.getBoundingClientRect();
      if (er.width < 8 || er.width > 220) continue;
      const cx = er.left + er.width / 2, cy = er.top + er.height / 2;
      const sf = Math.floor(((cx - r.left) / r.width) * 8), sr = Math.floor(((cy - r.top) / r.height) * 8);
      if (sf < 0 || sf > 7 || sr < 0 || sr > 7) continue;
      if (screen[sr][sf]) continue; // keep the first (outermost) match per square
      screen[sr][sf] = code;
      count++;
    }
    if (count < 4) return null;
    // orientation: a board is "flipped" (Black's own view) when Black's king sits in the top screen
    // row instead of White's -- the overwhelmingly common convention is your own king at the bottom.
    let flipped = false;
    for (let sf = 0; sf < 8; sf++) {
      if (screen[0][sf] === 'K') flipped = true;
      if (screen[0][sf] === 'k') flipped = false;
    }
    // Pass 2: fold screen rows/columns into the canonical grid[rank][file] (rank 7 = the 8th rank,
    // file 0 = the a-file, always from White's side) -- same remapping the Lichess reader does.
    const grid = emptyGrid();
    for (let sr = 0; sr < 8; sr++) for (let sf = 0; sf < 8; sf++) {
      if (!screen[sr][sf]) continue;
      const rank = flipped ? sr : 7 - sr, file = flipped ? 7 - sf : sf;
      grid[rank][file] = screen[sr][sf];
    }
    // whose move: diff against the last snapshot. The square a piece just landed on (capture or
    // not) tells us who just moved, the same way the site-specific readers use a "last move"
    // highlight class -- here we work it out from the position itself instead of a class name.
    let lastTo = null;
    if (prevGenericGrid) {
      for (let rr = 0; rr < 8 && !lastTo; rr++) for (let f = 0; f < 8; f++) {
        if (grid[rr][f] && grid[rr][f] !== prevGenericGrid[rr][f]) { lastTo = [f, rr]; break; }
      }
    }
    prevGenericGrid = grid.map((row) => row.slice());
    return { grid, flipped, lastTo, dragging: false };
  }

  const emptyGrid = () => Array.from({ length: 8 }, () => Array(8).fill(null)); // grid[rank][file]

  function readChessCom(board) {
    const grid = emptyGrid();
    let count = 0, dragging = false;
    for (const el of board.querySelectorAll('.piece')) {
      if (el.closest('.promotion-window, .promotion-area')) continue;
      if (el.classList.contains('dragging')) dragging = true;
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
    return { grid, flipped: board.classList.contains('flipped'), lastTo, dragging };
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
    let count = 0, dragging = false;
    for (const el of board.querySelectorAll('piece')) {
      const cl = el.classList;
      if (cl.contains('dragging')) { dragging = true; continue; }
      if (cl.contains('ghost') || cl.contains('fading')) continue;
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
    return { grid, flipped: isFlipped, lastTo, dragging };
  }

  // ---------------------------------------------------------------- clock reading
  // Best-effort: reads the on-page clock text for both players. Site markup for clocks shifts
  // more often than the board itself, so every selector here is tried in order and the feature
  // simply stays quiet (no warning, ever) if none of them find a number — it never guesses.
  function parseClockText(t) {
    if (!t) return null;
    t = t.trim().replace(/^[^\d]*/, '');
    const m = /^(\d+):(\d\d)(?::(\d\d))?(?:\.(\d))?$/.exec(t) || /^(\d+):(\d\d)$/.exec(t);
    if (m) {
      if (m[3] !== undefined) return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (m[4] ? +m[4] / 10 : 0);
      return (+m[1]) * 60 + (+m[2]) + (m[4] ? +m[4] / 10 : 0);
    }
    const s = /^(\d+(?:\.\d+)?)$/.exec(t);
    return s ? +s[1] : null;
  }
  function readClocks() {
    if (SITE === 'lichess') {
      const top = document.querySelector('.rclock-top .time, .rclock.rclock-top .time');
      const bot = document.querySelector('.rclock-bottom .time, .rclock.rclock-bottom .time');
      const top2 = top && parseClockText(top.textContent);
      const bot2 = bot && parseClockText(bot.textContent);
      if (top2 == null && bot2 == null) return null;
      // bottom clock belongs to whichever side faces the viewer, i.e. !flipped -> white at bottom
      return flipped ? { w: top2, b: bot2 } : { w: bot2, b: top2 };
    }
    const wEl = document.querySelector('[data-cy="clock-white"], .clock-component.clock-white, .clock-white [class*="clock-time"]');
    const bEl = document.querySelector('[data-cy="clock-black"], .clock-component.clock-black, .clock-black [class*="clock-time"]');
    const w = wEl && parseClockText(wEl.textContent);
    const b = bEl && parseClockText(bEl.textContent);
    if (w == null && b == null) return null;
    return { w, b };
  }
  // ---------------------------------------------------------------- opponent scouting
  // Best-effort read of both players' usernames, so a game against someone you've already played
  // can surface what you know about them from past reviewed games. Same spirit as the clock
  // reader above: several selectors tried, silently gives up rather than guessing a name.
  function readPlayerNames() {
    if (SITE === 'lichess') {
      const top = document.querySelector('.ruser-top a.user-link, .ruser-top .user-link, .game__meta .ruser-top');
      const bot = document.querySelector('.ruser-bottom a.user-link, .ruser-bottom .user-link, .game__meta .ruser-bottom');
      const topName = top && top.textContent.trim().replace(/\s+/g, ' ');
      const botName = bot && bot.textContent.trim().replace(/\s+/g, ' ');
      if (!topName && !botName) return null;
      return flipped ? { w: topName || null, b: botName || null } : { w: botName || null, b: topName || null };
    }
    const wEl = document.querySelector('[data-cy="player-white-username"], .player-component.white .user-username-component, .board-layout-player-bottom:not(.flipped) [class*="user-username"]');
    const bEl = document.querySelector('[data-cy="player-black-username"], .player-component.black .user-username-component, .board-layout-player-top [class*="user-username"]');
    const w = wEl && wEl.textContent.trim().replace(/\s+/g, ' ');
    const b = bEl && bEl.textContent.trim().replace(/\s+/g, ' ');
    if (!w && !b) return null;
    return { w: w || null, b: b || null };
  }
  // ---------------------------------------------------------------- move timing advisor
  // Purely informational: tells you whether the engine's top choice has settled down or is still
  // shifting between candidates, so you know whether more thinking time is likely to change
  // anything. It never touches the board or the clock — it only answers "is now a good moment
  // to commit", not "which move" (that's the existing arrow/line display) and never plays one.
  let timingState = { fen: null, uci: null, holdDepth: 0, flips: 0, samples: 0 };
  function trackMoveTiming(fen, depth, uci) {
    if (timingState.fen !== fen) timingState = { fen, uci: null, holdDepth: 0, flips: 0, samples: 0 };
    timingState.samples++;
    if (uci !== timingState.uci) {
      if (timingState.uci !== null && depth >= 8) timingState.flips++;
      timingState.uci = uci;
      timingState.holdDepth = depth;
    }
  }
  function moveTimingVerdict() {
    if (settings.moveTiming === false) return null;
    if (!pos || myColorGuess() !== pos.stm) return null; // only meaningful on your own move
    const best = lines[1];
    if (!best || !best.pv || !best.pv[0] || timingState.fen !== pos.fen) return null;
    const depth = best.depth;
    // need at least a couple of readings before the current move's "hold time" means anything —
    // otherwise a single first report at high depth looks indistinguishable from a just-changed move
    if (depth < 10 || timingState.samples < 2) return null;
    const held = depth - timingState.holdDepth; // how many depth-steps the current top move has survived
    if (timingState.flips === 0 && held >= 4 && depth >= 14) return 'settled';
    if (timingState.flips >= 2 || (held < 2 && depth >= 16)) return 'shifting';
    return null; // ambiguous either way — say nothing rather than guess
  }
  let lastOpponentSeen = '';
  let scoutCard = null;
  function trackOpponent() {
    if (settings.opponentScouting === false) return;
    const names = readPlayerNames();
    if (!names) return;
    const myColor = myColorGuess();
    const oppName = names[myColor === 'w' ? 'b' : 'w'];
    if (!oppName || oppName === lastOpponentSeen) return;
    lastOpponentSeen = oppName;
    scoutCard = null;
    const key = oppName.toLowerCase();
    chrome.storage.local.get({ sfaGames: [] }, (l) => {
      const games = (l.sfaGames || []).filter((g) => g.opponent && g.opponent.toLowerCase() === key);
      if (!games.length) return;
      const myResult = (g) => (g.result === '1/2-1/2' ? 'draw' : (g.result === '1-0') === (g.side === 'w') ? 'win' : g.result === '*' ? null : 'loss');
      let wins = 0, losses = 0, draws = 0, accSum = 0, accN = 0;
      const openings = {};
      let lowTimeBad = 0, lowTimeTotal = 0;
      for (const g of games) {
        const r = myResult(g);
        if (r === 'win') wins++; else if (r === 'loss') losses++; else if (r === 'draw') draws++;
        const myAcc = g.acc && g.acc[g.side];
        if (myAcc != null) { accSum += myAcc; accN++; }
        if (g.opening) openings[g.opening] = (openings[g.opening] || 0) + 1;
        // your own time-pressure record specifically against this opponent (reuses the per-game
        // timeEntries Game Review already stores -- not the opponent's clock, yours)
        for (const e of g.timeEntries || []) {
          if (e.left == null || e.left > 30) continue; // "low time" threshold, matches the Stats page's bucket
          lowTimeTotal++;
          if (e.cls === 'mistake' || e.cls === 'blunder' || e.cls === 'miss') lowTimeBad++;
        }
      }
      const topOpening = Object.entries(openings).sort((a, b) => b[1] - a[1])[0];
      scoutCard = {
        name: oppName, games: games.length, wins, losses, draws,
        avgAcc: accN ? accSum / accN : null,
        topOpening: topOpening ? topOpening[0] : null,
        // only surface this when there's a real, sizeable pattern, not noise from one or two moves
        lowTimeRate: lowTimeTotal >= 6 ? Math.round((lowTimeBad / lowTimeTotal) * 100) : null,
      };
      if (pos) renderDock();
    });
  }
  // very rough "how sharp is this position" read, using only the legal-move count and whether
  // the side to move is in check — no extra engine calls, as requested.
  function positionComplexity(fen) {
    try {
      const g = new Chess(fen);
      const n = g.moves().length;
      if (g.isCheck()) return 'sharp';
      if (n <= 8) return 'simple';
      if (n >= 34) return 'sharp';
      return 'normal';
    } catch (_) { return null; }
  }
  // ---------------------------------------------------------------- blunder guard
  // Live games only get mistake feedback at the end, in Game Review — this surfaces it the moment
  // the post-move search comes back, loud enough to actually notice mid-game. It can only react
  // after your move has already been made (the site, not this extension, owns the board and the
  // move is already sent the instant you drop the piece) — it does not and cannot block a move
  // before it happens.
  let pendingGuard = null; // {moverColor, preWin, fenBefore, bestPv} set right after your move, cleared once judged
  let blunderAlert = null; // {lossPct, bestSan, playedSan} while the alert banner is showing
  const BLUNDER_GUARD_LOSS = 20; // percentage points of win-chance lost to count as a guard-worthy blunder
  let clockHist = null; // last clock reading {w,b,t}, to measure time spent on the move just played
  // running per-move time-spent log for the current game, correlated with move quality at review
  // time (see saveGame) to build the "time pressure" report on the Stats page. Resets whenever
  // tracking restarts from a fresh position (see the `!prevPos` branch below) -- if the extension
  // loaded mid-game, this only covers moves from that point on, same honest limitation as the
  // clock-awareness feature it's built on.
  let timeLog = [];
  let clockNote = '';
  const CLOCK_SLOW_SIMPLE = 25; // seconds: flag spending this long in a near-forced/simple position
  const CLOCK_FAST_SHARP = 3; // seconds: flag moving this fast in a genuinely sharp position
  function trackClock(fenBefore, moverColor) {
    clockNote = '';
    if (settings.clockAwareness === false) { clockHist = null; return; }
    const now = readClocks();
    const prev = clockHist;
    clockHist = now ? { w: now.w, b: now.b, t: Date.now() } : null;
    if (!now || !prev || prev[moverColor] == null || now[moverColor] == null) return;
    const spent = prev[moverColor] - now[moverColor];
    if (spent < 0.5 || spent > 1800) return; // clock reset/new game/garbage read — ignore
    timeLog.push({ color: moverColor, spent, left: now[moverColor] });
    const full = +fenBefore.split(' ')[5];
    const bookish = !!(OPENINGS && OPENINGS[bookKey(fenBefore)]) && full <= 12;
    if (bookish) return;
    const cx = positionComplexity(fenBefore);
    if (!cx) return;
    if (cx === 'simple' && spent >= CLOCK_SLOW_SIMPLE) {
      clockNote = `⏱️ ${Math.round(spent)}s spent on a fairly simple position — worth watching the clock here.`;
    } else if (cx === 'sharp' && spent <= CLOCK_FAST_SHARP) {
      clockNote = `⏱️ Only ${spent.toFixed(1)}s on a sharp position — make sure that was checked carefully.`;
    }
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
  const placementOf = (fen) => fen.split(' ')[0];

  // ---------------------------------------------------------------- move list → exact position
  const FIGS = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N' };
  const SAN_RE = /(O-O-O|O-O|0-0-0|0-0|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?)[+#]?/;

  function cleanSan(text) {
    if (!text) return null;
    let t = text.replace(/[♔♕♖♗♘♚♛♜♝♞]/g, (c) => FIGS[c]).replace(/\s+/g, '').replace(/^\d+\.+/, '');
    const m = SAN_RE.exec(t);
    return m ? m[1].replace(/0/g, 'O') : null;
  }

  // Chess.com draws piece letters as icon spans with data-figurine="N"; put the letter back.
  function nodeText(el) {
    if (!el.querySelector('[data-figurine]')) return el.textContent;
    const c = el.cloneNode(true);
    for (const f of c.querySelectorAll('[data-figurine]')) f.replaceWith(f.getAttribute('data-figurine'));
    return c.textContent;
  }

  function readMoveList() {
    let els = [];
    if (SITE === 'lichess') {
      els = [...document.querySelectorAll('l4x kwdb, rm6 kwdb')];
      if (!els.length) els = [...document.querySelectorAll('.tview2 > move')].map((m) => m.querySelector('san') || m);
    } else {
      const seen = new Set();
      for (const el of document.querySelectorAll(
        'wc-simple-move-list .node, vertical-move-list .node, .move-list-wrapper .node, .play-controller-moves .node, .move-list .node, .main-line-ply'
      )) {
        if (seen.has(el) || el.closest('.subline, .move-list-variation, .variation')) continue;
        // a .main-line-ply inside a .node we already took is the same move
        const parentNode = el.parentElement && el.parentElement.closest('.node');
        if (parentNode && seen.has(parentNode)) continue;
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

  let listKey = '', listPositions = [];
  function replay(sans) {
    const key = sans.join(' ');
    if (key === listKey) return listPositions;
    listKey = key;
    const g = new Chess();
    const out = [g.fen()];
    for (const san of sans) {
      let m = null;
      try { m = g.move(san, { strict: false }); } catch (_) { m = null; }
      if (!m) break;
      out.push(g.fen());
    }
    listPositions = out;
    return out;
  }

  // Board-only guess (last resort): side to move from the last-move highlight, castling from piece placement.
  function findKing(grid, k) {
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if (grid[r][f] === k) return true;
    return false;
  }
  // Rebuilds grid[rank][file] from a FEN placement field — the inverse of gridToPlacement, used
  // to compare this tick's board against the last position we were sure of.
  function placementToGrid(placement) {
    const grid = emptyGrid();
    const rows = placement.split('/');
    for (let i = 0; i < 8; i++) {
      const r = 7 - i; // row 0 of the FEN string is rank 8
      let f = 0;
      for (const c of rows[i] || '') {
        if (/[1-8]/.test(c)) f += +c;
        else { grid[r][f] = c; f++; }
      }
    }
    return grid;
  }
  // When the board-only fallback is all we have, a two-square pawn push should still register as
  // one — otherwise the engine can be blind to a legal en-passant capture that's actually on the
  // board right now, which is a real (if rare) correctness gap, not just a style nit.
  function guessEnPassant(g, lastTo) {
    if (!lastTo || !pos) return '-';
    const [file, rank] = lastTo;
    const piece = g[rank][file];
    if (piece !== 'P' && piece !== 'p') return '-';
    const prev = placementToGrid(placementOf(pos.fen));
    if (piece === 'P' && rank === 3 && prev[1][file] === 'P' && !g[1][file] && !g[2][file]) return 'abcdefgh'[file] + '3';
    if (piece === 'p' && rank === 4 && prev[6][file] === 'p' && !g[6][file] && !g[5][file]) return 'abcdefgh'[file] + '6';
    return '-';
  }
  function guessFen(state) {
    const g = state.grid;
    if (!findKing(g, 'K') || !findKing(g, 'k')) return null;
    let stm;
    if (settings.side === 'w' || settings.side === 'b') stm = settings.side;
    else if (state.lastTo) { const p = g[state.lastTo[1]][state.lastTo[0]]; stm = p === p.toUpperCase() ? 'b' : 'w'; }
    else if (gridToPlacement(g) === START) stm = 'w';
    else stm = state.flipped ? 'b' : 'w';
    let castle = '';
    if (g[0][4] === 'K') { if (g[0][7] === 'R') castle += 'K'; if (g[0][0] === 'R') castle += 'Q'; }
    if (g[7][4] === 'k') { if (g[7][7] === 'r') castle += 'k'; if (g[7][0] === 'r') castle += 'q'; }
    const placement = gridToPlacement(g);
    let ep = '-';
    try { ep = guessEnPassant(g, state.lastTo); } catch (_) {}
    // Half-move/fullmove counters stay hardcoded at 0 1 deliberately, same as before: we can't
    // reliably tell a pawn push from a piece move from the grid alone in this fallback path, so
    // guessing at them risks a wrong 50-move-rule draw call, which is worse than the counters
    // just being cosmetically off. The en-passant square above is the one fallback-FEN field we
    // can always get right, since a double pawn push is unambiguous from the grid alone.
    for (const side of [stm, stm === 'w' ? 'b' : 'w']) {
      const fen = `${placement} ${side} ${castle || '-'} ${ep} 0 1`;
      try { new Chess(fen); return fen; } catch (_) {} // chess.js rejects impossible positions (e.g. wrong side in check)
    }
    return null;
  }

  let lastExact = null; // last position we were certain about
  function resolvePosition(state) {
    const placement = gridToPlacement(state.grid);
    const forced = settings.side === 'w' || settings.side === 'b';

    if (!forced) {
      // 1) The site's move list, replayed. Works when you click back through a game too.
      const sans = readMoveList();
      if (sans.length) {
        const list = replay(sans);
        for (let i = list.length - 1; i >= 0; i--) {
          if (placementOf(list[i]) === placement) return { fen: list[i], exact: true, hist: list.slice(0, i + 1) };
        }
      }
      // 2) One legal move on from the last exact position (covers a move list that lags behind the board).
      if (lastExact) {
        if (placementOf(lastExact) === placement) return { fen: lastExact, exact: true };
        try {
          const g = new Chess(lastExact);
          for (const m of g.moves({ verbose: true })) {
            g.move(m);
            const f = g.fen();
            g.undo();
            if (placementOf(f) === placement) return { fen: f, exact: true };
          }
        } catch (_) {}
      }
      // 3) Starting position
      if (placement === START) return { fen: new Chess().fen(), exact: true };
    }
    // 4) Best guess from the board alone
    const fen = guessFen(state);
    return fen ? { fen, exact: false } : null;
  }

  // ---------------------------------------------------------------- SAN helpers
  function uciToSan(fen, uci) {
    try {
      const g = new Chess(fen);
      const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      return m ? m.san : uci;
    } catch (_) { return uci; }
  }

  // ---------------------------------------------------------------- in-board layers
  // Arrows are drawn INSIDE the board element, so they scroll with it and stay under the site's menus.
  const SVGNS = 'http://www.w3.org/2000/svg';
  const boardSvg = document.createElementNS(SVGNS, 'svg');
  boardSvg.setAttribute('class', 'sfa-boardsvg');
  boardSvg.setAttribute('viewBox', '0 0 800 800');
  boardSvg.setAttribute('preserveAspectRatio', 'none');
  boardSvg.innerHTML =
    '<defs><filter id="sfa-shadow" x="-20%" y="-20%" width="140%" height="140%">' +
    '<feDropShadow dx="0" dy="4" stdDeviation="3.5" flood-color="#000" flood-opacity="0.4"/></filter>' +
    '<filter id="sfa-glow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="6" result="a"/><feGaussianBlur stdDeviation="16" result="b"/>' +
    '<feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="a"/></feMerge></filter></defs>' +
    '<g class="sfa-arrows"></g><g class="sfa-fx"></g>';
  const arrowLayer = boardSvg.querySelector('.sfa-arrows');
  const boardFxLayer = boardSvg.querySelector('.sfa-fx');

  function ensureBoardSvg() {
    if (!boardEl) return false;
    if (boardSvg.parentNode !== boardEl || boardEl.lastElementChild !== boardSvg) {
      try { boardEl.appendChild(boardSvg); } catch (_) { return false; }
    }
    return true;
  }

  // Square highlights sit INSIDE the board, underneath the pieces; the move-classification badge
  // (like Chess.com's) sits on the destination square's corner.
  const hintLayer = document.createElement('div');
  hintLayer.className = 'sfa-hints';
  // hover dots and line-player ghosts sit above the pieces
  const fxLayer = document.createElement('div');
  fxLayer.className = 'sfa-fx';
  let dimSquares = [], dimEls = [];
  const badgeLayer = document.createElement('div');
  badgeLayer.className = 'sfa-badges';
  let lastHintKey = '';
  function ensureHintLayer() {
    if (!boardEl) return false;
    if (hintLayer.parentNode !== boardEl) {
      try { boardEl.insertBefore(hintLayer, boardEl.firstChild); } catch (_) { return false; }
      lastHintKey = '';
    }
    if (badgeLayer.parentNode !== boardEl || boardEl.lastElementChild !== badgeLayer) {
      try { boardEl.appendChild(badgeLayer); } catch (_) { return false; }
    }
    return true;
  }
  function squareBox(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return { left: (flipped ? 7 - f : f) * 12.5, top: (flipped ? r : 7 - r) * 12.5 };
  }
  function renderHints(move, cls, onlyFrom) {
    const key = (move || '') + '|' + flipped + '|' + (cls || '') + '|' + (onlyFrom ? 1 : 0) + settings.arrowTheme + settings.fxGhost + settings.bestColor;
    if (key === lastHintKey && hintLayer.parentNode === boardEl) return;
    if (!move) { hintLayer.innerHTML = ''; badgeLayer.innerHTML = ''; lastHintKey = key; return; }
    if (!ensureHintLayer()) return;
    const strip = (k) => k.split('|').filter((_, i) => i !== 2).join('|');
    const sameMove = strip(lastHintKey) === strip(key);
    lastHintKey = key;
    const c = onlyFrom ? CLASS_COLOR.best : bestColorFor(cls);
    hintLayer.style.setProperty('--sfa-c', c);
    const a = squareBox(move.slice(0, 2)), b = squareBox(move.slice(2, 4));
    if (!sameMove) {
      const capture = !!pieceElAt(move.slice(2, 4));
      const img = capture || settings.fxGhost === false ? '' : pieceImage(move.slice(0, 2));
      const minimal = settings.arrowTheme === 'minimal' || settings.arrowTheme === 'classic';
      hintLayer.classList.toggle('sfa-hints-flat', minimal);
      hintLayer.innerHTML = onlyFrom
        ? `<div class="sfa-sq sfa-sq-from" style="left:${a.left}%;top:${a.top}%"><i class="sfa-glow"></i><i class="sfa-corners"></i></div>`
        : `<div class="sfa-sq sfa-sq-from" style="left:${a.left}%;top:${a.top}%"><i class="sfa-glow"></i><i class="sfa-corners"></i></div>` +
        (capture
          ? `<div class="sfa-sq sfa-sq-to sfa-sq-capture" style="left:${b.left}%;top:${b.top}%"><i class="sfa-ripple"></i><i class="sfa-ripple sfa-r2"></i><i class="sfa-cross"></i></div>`
          : `<div class="sfa-sq sfa-sq-to" style="left:${b.left}%;top:${b.top}%"><i class="sfa-ripple"></i><i class="sfa-ripple sfa-r2"></i>` +
            (img ? `<i class="sfa-ghost" style="background-image:${img.replace(/"/g, "'")}"></i>` : '<i class="sfa-dot"></i>') + `</div>`);
    }
    badgeLayer.innerHTML = cls && !onlyFrom
      ? `<div class="sfa-badge sfa-badge-${cls}" style="left:${b.left + 12.5}%;top:${b.top}%" title="${CLASS_LABEL[cls]}">${CLASS_ICON[cls]}</div>`
      : '';
    // give the badge's first appearance a board-level moment to go with it, instead of just
    // popping the little SVG in silently — brilliant moves also get the full starburst
    if (cls && !onlyFrom && !sameMove && vfxOn() && globalThis.SFA_VFX) {
      const [bx, by] = squareCenter(move.slice(2, 4));
      if (cls === 'brilliant') { SFA_VFX.brilliant(bx, by); }
      else if (cls === 'great') { SFA_VFX.badge(bx, by, CLASS_COLOR.great, true); }
    }
  }


  // Outline + glow on the site's OWN piece elements: the piece to move gets an outline in the move's
  // colour, and a piece about to be captured gets a red one. Because the class goes on the real piece,
  // the outline traces that piece set's exact silhouette. Sized from the piece so it scales with the board.
  const marks = { move: { sq: null, color: '', el: null, cls: 'sfa-piece-glow' }, target: { sq: null, color: '', el: null, cls: 'sfa-piece-target' } };
  try { CSS.registerProperty({ name: '--sfa-pulse', syntax: '<number>', inherits: false, initialValue: '0' }); } catch (_) {}
  function pieceElAt(sq) {
    if (!boardEl || !sq) return null;
    if (SITE === 'chesscom') {
      const cls = '.piece.square-' + (FILES.indexOf(sq[0]) + 1) + sq[1];
      return boardEl.querySelector(cls + ':not(.dragging)') || boardEl.querySelector(cls);
    }
    const wrap = boardEl.closest('.cg-wrap');
    const isFlipped = !!(wrap && wrap.classList.contains('orientation-black'));
    const size = boardEl.getBoundingClientRect().width / 8;
    if (!size) return null;
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    const want = isFlipped ? [7 - f, r] : [f, 7 - r];
    for (const el of boardEl.querySelectorAll('piece')) {
      if (el.classList.contains('ghost') || el.classList.contains('fading')) continue;
      const xy = parseTranslate(el);
      if (xy && Math.round(xy[0] / size) === want[0] && Math.round(xy[1] / size) === want[1]) return el;
    }
    return null;
  }
  function setPieceGlow(sq, color, targetSq) {
    marks.move.sq = sq || null; marks.move.color = color || '';
    marks.target.sq = targetSq || null; marks.target.color = THREAT_COLOR;
    syncPieceGlow();
  }
  // Called every frame too, because the sites re-create and re-class their piece elements.
  function syncPieceGlow() {
    for (const m of Object.values(marks)) {
      let want = settings.enabled && m.sq ? pieceElAt(m.sq) : null;
      if (want && m === marks.target && want === marks.move.el) want = null;
      if (m.el && m.el !== want) {
        m.el.classList.remove(m.cls);
        m.el.style.removeProperty('--sfa-glow');
        m.el.style.removeProperty('--sfa-ow');
      }
      m.el = want;
      if (!want) continue;
      if (!want.classList.contains(m.cls)) want.classList.add(m.cls);
      if (want.style.getPropertyValue('--sfa-glow') !== m.color) want.style.setProperty('--sfa-glow', m.color);
      const ow = Math.max(1.4, Math.min(4, want.getBoundingClientRect().width * 0.03)).toFixed(1) + 'px';
      if (want.style.getPropertyValue('--sfa-ow') !== ow) want.style.setProperty('--sfa-ow', ow);
    }
  }
  const anyMark = () => marks.move.sq || marks.move.el || marks.target.sq || marks.target.el;
  // the piece's own image, for the "ghost" preview on the target square
  function pieceImage(sq) {
    const el = pieceElAt(sq);
    if (!el) return '';
    const bg = getComputedStyle(el).backgroundImage;
    return bg && bg !== 'none' ? bg : '';
  }

  // ---------------------------------------------------------------- arrows
  function squareCenter(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return [(flipped ? 7 - f : f) * 100 + 50, (flipped ? r : 7 - r) * 100 + 50];
  }
  const P = (pt) => pt[0].toFixed(1) + ',' + pt[1].toFixed(1);
  const norm = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };

  // Shaft centre line + arrowhead. Knight moves bend into an L with a rounded corner.
  function arrowGeom(move, width) {
    const from = move.slice(0, 2), to = move.slice(2, 4);
    const A = squareCenter(from), B = squareCenter(to);
    const df = Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0]));
    const dr = Math.abs(+from[1] - +to[1]);
    const knight = (df === 1 && dr === 2) || (df === 2 && dr === 1);
    const pts = knight ? [A, Math.abs(B[0] - A[0]) > Math.abs(B[1] - A[1]) ? [B[0], A[1]] : [A[0], B[1]], B] : [A, B];
    const L = pts[pts.length - 2];
    const u = norm(L, B), n = [-u[1], u[0]];
    const tip = [B[0] - u[0] * 6, B[1] - u[1] * 6];
    const headLen = width * 2.2, headHalf = width * 1.45, notch = width * 0.42;
    const base = [tip[0] - u[0] * headLen, tip[1] - u[1] * headLen];
    const neck = [base[0] + u[0] * notch, base[1] + u[1] * notch]; // where the shaft meets the swept-back head
    const v = norm(A, pts[1]);
    const tail = [A[0] + v[0] * 22, A[1] + v[1] * 22];
    // shaft path (stops inside the head so the joint is seamless)
    let d = `M${P(tail)}`;
    if (knight) {
      const C = pts[1], r = 26;
      const c1 = [C[0] - v[0] * r, C[1] - v[1] * r], c2 = [C[0] + u[0] * r, C[1] + u[1] * r];
      d += ` L${P(c1)} Q${P(C)} ${P(c2)}`;
    }
    d += ` L${P(neck)}`;
    const head = [
      [base[0] + n[0] * headHalf, base[1] + n[1] * headHalf],
      tip,
      [base[0] - n[0] * headHalf, base[1] - n[1] * headHalf],
      neck,
    ];
    // full centre line for the draw-in mask and the shine
    const full = d + ` L${P(tip)}`;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    // inner bevel facet of the head (a smaller copy pulled toward its centre) for a 3D, cut-glass look
    const cen = [(head[0][0] + head[1][0] + head[2][0]) / 3, (head[0][1] + head[1][1] + head[2][1]) / 3];
    const bevel = head.slice(0, 3).map((p) => [p[0] + (cen[0] - p[0]) * 0.42, p[1] + (cen[1] - p[1]) * 0.42]);
    return { shaft: d, full, head: head.map(P).join(' '), bevel: bevel.map(P).join(' '), tail, tip, len, u };
  }

  const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const mixHex = (h, to, t) => { const a = hexRgb(h), b = hexRgb(to); return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  let fxSeq = 0;

  // a = { uci, color, opacity, width, best, rank, threat }, anim = 'draw' | 'fade' | 'keep'
  function arrowSvg(a, anim) {
    const theme = settings.arrowTheme || 'neon';
    const w = theme === 'minimal' ? Math.round(a.width * 0.6) : a.width;
    const g = arrowGeom(a.uci, w);
    const id = 'sfag' + (++fxSeq);
    const xy = `x1="${g.tail[0].toFixed(1)}" y1="${g.tail[1].toFixed(1)}" x2="${g.tip[0].toFixed(1)}" y2="${g.tip[1].toFixed(1)}"`;
    const c = a.color;
    const deep = mixHex(c, '#000000', 0.22), light = mixHex(c, '#ffffff', 0.28), rim = mixHex(c, '#000000', 0.5);
    let defs =
      // colour runs dark at the tail to bright at the tip
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${xy}><stop offset="0" stop-color="${deep}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${light}"/></linearGradient>` +
      // the arrow grows out of the piece
      `<mask id="${id}m" maskUnits="userSpaceOnUse" x="-50" y="-50" width="900" height="900"><path class="sfa-drawmask" d="${g.full}" pathLength="1" stroke="#fff" stroke-width="${(w * 3.4).toFixed(1)}" fill="none" stroke-linejoin="round"/></mask>`;
    let body = '';
    // Classic (flat, like Chess.com's own arrows) and Minimal (thin, flat) styles
    if (!isNeon(theme)) {
      const dash = a.threat ? ` stroke-dasharray="${(w * 1.3).toFixed(1)} ${(w * 0.9).toFixed(1)}"` : '';
      body = `<path d="${g.shaft}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round"${dash}/><polygon points="${g.head}" fill="${c}" stroke="${c}" stroke-width="1" stroke-linejoin="round"/>`;
      let chip = '';
      if (a.rank > 1) {
        const cx = g.tail[0].toFixed(1), cy = g.tail[1].toFixed(1);
        chip = `<g class="sfa-chip"><circle cx="${cx}" cy="${cy}" r="12" fill="${c}"/><text x="${cx}" y="${(g.tail[1] + 5).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="800" fill="#fff" font-family="-apple-system,Segoe UI,sans-serif">${a.rank}</text></g>`;
      }
      return `<g class="sfa-arrow sfa-${anim}${a.threat ? ' sfa-threat' : ''}" opacity="${theme === 'minimal' ? 0.75 : 0.8}" style="--sfa-draw:.3s" mask="url(#${id}m)"><defs>${defs}</defs>${body}</g>${chip}`;
    }
    if (a.threat) {
      body =
        `<path d="${g.shaft}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${(w * 1.3).toFixed(1)} ${(w * 0.9).toFixed(1)}"/>` +
        `<polygon points="${g.head}" fill="${c}" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`;
      return `<g class="sfa-arrow sfa-threat sfa-${anim}" opacity="${a.opacity}" mask="url(#${id}m)"><defs>${defs}</defs>${body}</g>`;
    }
    if (a.best) {
      // shine that sweeps along the arrow + "energy" flowing toward the target square
      defs +=
        `<linearGradient id="${id}s" gradientUnits="userSpaceOnUse" ${xy}>` +
        `<stop offset="0" stop-color="#fff" stop-opacity="0"><animate attributeName="offset" values="-0.3;1.1" dur="2.4s" repeatCount="indefinite"/></stop>` +
        `<stop offset="0" stop-color="#fff" stop-opacity=".75"><animate attributeName="offset" values="-0.15;1.25" dur="2.4s" repeatCount="indefinite"/></stop>` +
        `<stop offset="0" stop-color="#fff" stop-opacity="0"><animate attributeName="offset" values="0;1.4" dur="2.4s" repeatCount="indefinite"/></stop>` +
        `</linearGradient>`;
      body += `<g class="sfa-aglow" filter="url(#sfa-glow)"><path d="${g.shaft}" fill="none" stroke="${c}" stroke-width="${w * 1.5}" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${g.head}" fill="${c}"/></g>`;
    }
    // dark rim
    body +=
      `<path d="${g.shaft}" fill="none" stroke="${rim}" stroke-opacity=".85" stroke-width="${w + 4.5}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<polygon points="${g.head}" fill="${rim}" fill-opacity=".85" stroke="${rim}" stroke-opacity=".85" stroke-width="4.5" stroke-linejoin="round"/>`;
    // body
    body +=
      `<path d="${g.shaft}" fill="none" stroke="url(#${id})" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<polygon points="${g.head}" fill="url(#${id})" stroke="url(#${id})" stroke-width="1" stroke-linejoin="round"/>`;
    // cut-glass facet on the head + a bright edge along its leading side
    body +=
      `<polygon points="${g.bevel}" fill="#fff" fill-opacity=".26" stroke="#fff" stroke-opacity=".35" stroke-width="1.2" stroke-linejoin="round"/>` +
      `<polyline points="${g.head.split(' ').slice(0, 2).join(' ')}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>`;
    // tube highlight down the middle of the shaft
    body += `<path d="${g.shaft}" fill="none" stroke="#fff" stroke-opacity=".32" stroke-width="${(w * 0.26).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" transform="translate(-1.2,-1.2)"/>`;
    if (a.best) {
      body +=
        `<path class="sfa-flow" d="${g.shaft}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="${(w * 0.34).toFixed(1)}" stroke-linecap="round" stroke-dasharray="1 26"/>` +
        `<path d="${g.shaft}" fill="none" stroke="url(#${id}s)" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<polygon points="${g.head}" fill="url(#${id}s)"/>`;
    }
    // best move: an energy comet with a fading tail races along the arrow, over and over
    let fx = '';
    if (a.best && settings.fxComet !== false && !a.line) {
      const cdur = Math.max(1.1, Math.min(1.9, g.len / 380)).toFixed(2);
      const hi = mixHex(c, '#ffffff', 0.6);
      for (let i = 4; i >= 0; i--) {
        const r = (w * (0.5 - i * 0.085)).toFixed(1), op = (1 - i * 0.19).toFixed(2), lag = (i * 0.045).toFixed(3);
        body +=
          `<circle r="${r}" fill="${i ? hi : '#fff'}" opacity="0" class="sfa-comet">` +
          `<animateMotion dur="${cdur}s" begin="${(0.5 + +lag).toFixed(3)}s" repeatCount="indefinite" path="${g.full}" keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines=".45 0 .35 1"/>` +
          `<animate attributeName="opacity" dur="${cdur}s" begin="${(0.5 + +lag).toFixed(3)}s" repeatCount="indefinite" values="0;${op};${op};0" keyTimes="0;.12;.82;1"/></circle>`;
      }
    }
    if (a.best && settings.fxSparkles !== false) {
      const hi = mixHex(c, '#ffffff', 0.6);
      // impact burst + twinkling sparkles where the arrow lands (outside the draw-in mask)
      const [tx, ty] = g.tip;
      const star = (x, y, sz, d) =>
        `<path class="sfa-spark" style="animation-delay:${d}s" transform="translate(${x.toFixed(1)},${y.toFixed(1)})" d="M0,${-sz} Q0,0 ${sz},0 Q0,0 0,${sz} Q0,0 ${-sz},0 Q0,0 0,${-sz}Z" fill="#fff"/>`;
      const n = [-g.u[1], g.u[0]];
      fx = `<g class="sfa-landfx" style="--sfa-c:${c}" pointer-events="none">` +
        (anim === 'draw' ? `<circle class="sfa-burst" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${(w * 1.3).toFixed(1)}" fill="none" stroke="${hi}" stroke-width="5" style="animation-delay:calc(var(--sfa-draw) - .05s)"/>` +
          `<circle class="sfa-burst sfa-burst2" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${(w * 0.9).toFixed(1)}" fill="${hi}" style="animation-delay:calc(var(--sfa-draw) - .05s)"/>` : '') +
        star(tx + n[0] * w * 2.6 - g.u[0] * w * 1.2, ty + n[1] * w * 2.6 - g.u[1] * w * 1.2, w * 0.62, 0.6) +
        star(tx - n[0] * w * 2.3 - g.u[0] * w * 2.2, ty - n[1] * w * 2.3 - g.u[1] * w * 2.2, w * 0.45, 1.3) +
        star(tx + g.u[0] * w * 1.6 - n[0] * w * 0.8, ty + g.u[1] * w * 1.6 - n[1] * w * 0.8, w * 0.36, 2.0) +
        `</g>`;
    }
    // number chip on the tail of alternative lines (matches the engine-line order)
    let chip = '';
    if (a.rank > 1 || a.line) {
      const cx = g.tail[0].toFixed(1), cy = g.tail[1].toFixed(1);
      chip = `<g class="sfa-chip${anim === 'keep' ? '' : ' sfa-chip-in'}"><circle cx="${cx}" cy="${cy}" r="13" fill="${rim}"/><circle cx="${cx}" cy="${cy}" r="11" fill="${c}"/>` +
        `<text x="${cx}" y="${(g.tail[1] + 5).toFixed(1)}" text-anchor="middle" font-size="15" font-weight="800" fill="#fff" font-family="-apple-system,Segoe UI,sans-serif">${a.rank}</text></g>`;
    }
    const cls = `sfa-arrow sfa-${anim}` + (a.best ? ' sfa-arrow-best' : '');
    const dur = Math.max(0.26, Math.min(0.5, g.len / 900)).toFixed(2);
    return `<g class="${cls}" opacity="${a.opacity}" style="--sfa-draw:${dur}s" filter="url(#sfa-shadow)" mask="url(#${id}m)"><defs>${defs}</defs>${body}</g>` +
      (fx ? `<g style="--sfa-draw:${dur}s">${fx}</g>` : '') + chip;
  }

  // ---------------------------------------------------------------- board effects
  // A captured piece bursts into shards; checkmate sets off confetti, a gold ring and a red "#".
  const fxG = (html, ms) => {
    if (!ensureBoardSvg()) return null;
    const g = document.createElementNS(SVGNS, 'g');
    g.innerHTML = html;
    boardFxLayer.appendChild(g);
    if (ms) setTimeout(() => g.remove(), ms);
    return g;
  };
  // The VFX engine (lib/vfx.js) draws on a canvas over the board; the SFX engine (lib/sfx.js)
  // makes the sounds live. Both follow the "Capture & Checkmate Effects" / "Cinematic Sounds" switches.
  const VFX = globalThis.SFA_VFX, SFX = globalThis.SFA_SFX;
  const vfxOn = () => settings.fxBoard !== false && VFX && boardEl && VFX.attach(boardEl);
  const sfxOn = () => settings.fxSound !== false && SFX;
  const panOf = (sq) => { const [x] = squareCenter(sq); return ((x - 400) / 400) * 0.6; };
  if (SFX) SFX.volume((settings.fxVol ?? 70) / 100);
  if (VFX) VFX.onPop = () => { if (sfxOn()) SFX.play('pop', { pan: Math.random() * 1.2 - 0.6 }); };
  // the browser only lets sound start after you've touched the page
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (sfxOn()) SFX.unlock(); }, { capture: true, passive: true });

  let mateFx = null;
  function mateBadge(kingSq) {
    if (mateFx) mateFx.remove();
    const [x, y] = squareCenter(kingSq);
    const bx = Math.min(x + 36, 778), by = Math.max(y - 36, 22);
    mateFx = fxG(`<g class="sfa-fx-mate" style="transform-origin:${bx}px ${by}px"><circle cx="${bx}" cy="${by}" r="21" fill="#fa412d" stroke="#fff" stroke-width="3"/>` +
      `<text x="${bx}" y="${by + 8}" text-anchor="middle" font-size="24" font-weight="900" fill="#fff" font-family="-apple-system,Segoe UI,sans-serif">#</text></g>`, 0);
  }
  function playMove(m, after) {
    const vfx = vfxOn(), sfx = sfxOn();
    const at = (sq) => squareCenter(sq);
    const mate = after.isCheckmate(), check = !mate && after.inCheck();
    let king = null;
    if (mate || check) for (const row of after.board()) for (const c of row) if (c && c.type === 'k' && c.color === after.turn()) king = c.square;
    const capSq = m.captured ? (m.flags.includes('e') ? m.to[0] + m.from[1] : m.to) : null;
    const capSide = m.color === 'w' ? 'b' : 'w';
    // light trail along the moved piece's path (knights take their L)
    if (vfx && VFX.trail) {
      const col = m.color === 'w' ? '#bfe3ff' : '#ffc98a';
      const a = at(m.from), b = at(m.to);
      let path = [a, b];
      if (m.piece === 'n') {
        const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
        path = [a, dx > dy ? [b[0], a[1]] : [a[0], b[1]], b];
      }
      VFX.trail(path, col);
      if (m.flags.includes('k') || m.flags.includes('q')) {
        const r = m.from[1], k = m.flags.includes('k');
        VFX.trail([at((k ? 'h' : 'a') + r), at((k ? 'f' : 'd') + r)], col);
      }
    }
    const bigCap = m.captured === 'q' || m.captured === 'r';
    if (capSq) {
      if (vfx) { const [x, y] = at(capSq); VFX.capture(x, y, capSide, { big: bigCap }); if (bigCap && VFX.punch) VFX.punch(0.018, 0.3); }
      if (sfx) SFX.play(bigCap ? 'capture-big' : 'capture', { pan: panOf(capSq) });
    } else if (m.flags.includes('k') || m.flags.includes('q')) {
      const rank = m.from[1], rookFrom = (m.flags.includes('k') ? 'h' : 'a') + rank, rookTo = (m.flags.includes('k') ? 'f' : 'd') + rank;
      if (vfx) { const [x1, y1] = at(m.to), [x2, y2] = at(rookTo); VFX.castle(x1, y1, x2, y2); }
      if (sfx) SFX.play('castle', { pan: panOf(m.to) });
      void rookFrom;
    } else if (vfx && !m.promotion) { const [x, y] = at(m.to); VFX.land(x, y); }
    if (m.promotion) {
      if (vfx) { const [x, y] = at(m.to); VFX.promote(x, y); }
      if (sfx) SFX.play('promote', { pan: panOf(m.to), delay: capSq ? 0.08 : 0 });
    }
    if (check && king) {
      if (vfx) { const [x, y] = at(king); setTimeout(() => VFX.check(x, y), 90); }
      if (sfx) SFX.play('check', { pan: panOf(king), delay: 0.09 });
    }
    if (mate && king) {
      setTimeout(() => {
        if (vfx) { const [x, y] = at(king); VFX.mate(x, y); if (VFX.punch) VFX.punch(0.05, 0.6); }
        mateBadge(king);
      }, 140);
      if (sfx) SFX.play('mate', { delay: 0.12 });
    }
  }
  // work out which single move turned the last position into this one, then play its effect
  function boardFx(prev, next) {
    if (mateFx) { mateFx.remove(); mateFx = null; }
    if (!prev || !next) return;
    if (settings.fxBoard === false && settings.fxSound === false) return;
    let g;
    try { g = new Chess(prev.fen); } catch (_) { return; }
    const want = placementOf(next.fen);
    for (const m of g.moves({ verbose: true })) {
      g.move(m);
      if (placementOf(g.fen()) === want) { playMove(m, g); return; }
      g.undo();
    }
  }

  // Only redraw when the arrows change. A brand new position draws arrows in; a deeper search
  // that changes its mind cross-fades; arrows that stay don't move at all.
  let arrowSig = '', arrowKeys = new Set(), arrowReq = -1;
  function setArrows(list) {
    if (!list.length) {
      if (arrowSig || arrowLayer.firstChild) { arrowLayer.innerHTML = ''; arrowSig = ''; arrowKeys = new Set(); }
      return;
    }
    if (!ensureBoardSvg()) return;
    const keys = list.map((a) => a.uci + ':' + a.color + ':' + (a.rank || 0) + (a.threat ? 'T' : '') + (a.line ? 'L' + a.opacity : ''));
    const sig = keys.join('|') + (flipped ? 'F' : '') + settings.arrowTheme + settings.fxComet + settings.fxSparkles;
    if (sig === arrowSig) return;
    const fresh = reqId !== arrowReq;
    arrowReq = reqId;
    arrowSig = sig;
    arrowLayer.innerHTML = list.map((a, i) => arrowSvg(a, arrowKeys.has(keys[i]) ? 'keep' : fresh ? 'draw' : 'fade')).join('');
    arrowKeys = new Set(keys);
  }

  // ---------------------------------------------------------------- Chess.com-style analysis panel
  // Built from Chess.com's own sidebar markup and design tokens (var(--color-…)), so it follows
  // whatever theme you pick in Chess.com's settings — dark, light, or any future change — live.
  const ICON = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M4.2 21.2 2.8 19.8 14.6 8l-1.8-.4L21 3l-4.6 8.2-.4-1.8z"/></svg>';
  const ICON_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="18.5" cy="12" r="2" fill="currentColor"/></svg>';
  const ICON_GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.6 2.5l.5 2.3c.6.2 1.2.5 1.7.9l2.2-.8 1.6 2.8-1.8 1.5c.1.6.1 1.3 0 1.9l1.8 1.5-1.6 2.8-2.2-.8c-.5.4-1.1.7-1.7.9l-.5 2.3h-3.2l-.5-2.3c-.6-.2-1.2-.5-1.7-.9l-2.2.8-1.6-2.8 1.8-1.5c-.1-.6-.1-1.3 0-1.9L4.4 7.7 6 4.9l2.2.8c.5-.4 1.1-.7 1.7-.9l.5-2.3h3.2zM12 9a3 3 0 100 6 3 3 0 000-6z" transform="translate(0 1.5)"/></svg>';
  const ICON_CARET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 9.5h11L12 16z"/></svg>';
  const ICON_BOOK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5.5c3.2-.8 6-.3 8 1.4v12.6c-2-1.6-4.8-2.1-8-1.3V5.5zm18 0c-3.2-.8-6-.3-8 1.4v12.6c2-1.6 4.8-2.1 8-1.3V5.5z"/></svg>';
  const ICON_SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10.5 3a7.5 7.5 0 015.9 12.1l4.75 4.75-1.4 1.4-4.75-4.75A7.5 7.5 0 1110.5 3zm0 2a5.5 5.5 0 100 11 5.5 5.5 0 000-11z"/></svg>';
  const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.5 4.5L8 12l7.5 7.5 1.4-1.4L10.8 12l6.1-6.1z"/></svg>';

  const dock = document.createElement('div');
  dock.id = 'sfa-dock';
  dock.innerHTML = `
    <div class="sfa-hd"><span class="sfa-hd-ic">${ICON}</span><h1 class="sfa-hd-title">Stockfish Arrow</h1></div>
    <div class="sfa-bg-alert" hidden></div>
    <div class="sfa-tabs"><button type="button" class="sfa-tab sfa-on" data-v="analysis">Analysis</button><button type="button" class="sfa-tab" data-v="review">Review</button><button type="button" class="sfa-tab" data-v="explorer">Explorer</button><button type="button" class="sfa-tab" data-v="openings">Openings</button><button type="button" class="sfa-tab" data-v="coach">Coach</button></div>
    <div class="sfa-coach"></div>
    <div class="sfa-explorer">
      <div class="sfa-exp-db"><button type="button" class="sfa-on" data-db="masters">Masters</button><button type="button" data-db="lichess">Lichess</button></div>
      <div class="sfa-exp-body"></div>
    </div>
    <div class="sfa-openings">
      <div class="sfa-op-search"><span class="sfa-op-search-ic">${ICON_SEARCH}</span><input type="text" class="sfa-op-q" placeholder="Search openings by name or ECO (e.g. Sicilian, B20)" autocomplete="off"></div>
      <div class="sfa-op-body"></div>
    </div>
    <div class="sfa-opts">
      <div class="sfa-opts-left">
        <div class="sfa-switch"><input type="checkbox" id="sfa-sw" class="sfa-sw-cb"><label for="sfa-sw" class="sfa-sw-label"><span class="sfa-sw-btn"><svg viewBox="0 0 90 90" class="sfa-sw-glyph"><path class="sfa-sw-on" d="M37 64 19 46l6-6 12 12 28-28 6 6z"/><path class="sfa-sw-off" d="M28 22l17 17 17-17 6 6-17 17 17 17-6 6-17-17-17 17-6-6 17-17-17-17z"/></svg></span></label></div>
        <label for="sfa-sw" class="sfa-opts-name">Analysis</label>
        <button type="button" class="sfa-iconbtn sfa-menu-btn" aria-label="More options">${ICON_DOTS}</button>
      </div>
      <div class="sfa-opts-right"><span class="sfa-opts-depth"></span><button type="button" class="sfa-iconbtn sfa-gear-btn" aria-label="Settings">${ICON_GEAR}</button></div>
    </div>
    <div class="sfa-lines"></div>
    <div class="sfa-fb"></div>
    <div class="sfa-extra"></div>
    <div class="sfa-eco"><span class="sfa-eco-name"></span><span class="sfa-eco-ic">${ICON_BOOK}</span></div>
    <div class="sfa-trainer" style="display:none"></div>
    <div class="sfa-pop" hidden>
      <div class="sfa-pop-row"><span>Number of Lines</span><div class="sfa-seg" data-k="multipv"><button data-v="1">1</button><button data-v="2">2</button><button data-v="3">3</button></div></div>
      <div class="sfa-pop-row"><span>Depth</span><div class="sfa-seg" data-k="depth"><button data-v="12">12</button><button data-v="16">16</button><button data-v="20">20</button><button data-v="24">24</button></div></div>
      <div class="sfa-pop-row"><label for="sfa-sw2">Explain Best Move</label><div class="sfa-switch"><input type="checkbox" id="sfa-sw2" class="sfa-sw-cb"><label for="sfa-sw2" class="sfa-sw-label"><span class="sfa-sw-btn"></span></label></div></div>
      <div class="sfa-pop-row"><label for="sfa-sw3">Show Threats</label><div class="sfa-switch"><input type="checkbox" id="sfa-sw3" class="sfa-sw-cb"><label for="sfa-sw3" class="sfa-sw-label"><span class="sfa-sw-btn"></span></label></div></div>
      <div class="sfa-pop-row"><label for="sfa-sw4">Hint First</label><div class="sfa-switch"><input type="checkbox" id="sfa-sw4" class="sfa-sw-cb"><label for="sfa-sw4" class="sfa-sw-label"><span class="sfa-sw-btn"></span></label></div></div>
      <div class="sfa-pop-row"><label for="sfa-sw5">Hover Preview</label><div class="sfa-switch"><input type="checkbox" id="sfa-sw5" class="sfa-sw-cb"><label for="sfa-sw5" class="sfa-sw-label"><span class="sfa-sw-btn"></span></label></div></div>
      <div class="sfa-pop-row sfa-pop-col"><span>Arrow Style</span><div class="sfa-seg sfa-seg-s sfa-seg-wrap" data-k="arrowTheme"><button data-v="neon">Neon</button><button data-v="ice">Ice</button><button data-v="fire">Fire</button><button data-v="gold">Gold</button><button data-v="toxic">Toxic</button><button data-v="classic">Classic</button><button data-v="minimal">Minimal</button></div></div>
      <div class="sfa-pop-row sfa-pop-col"><span>Panel</span><div class="sfa-seg sfa-seg-s sfa-seg-wrap" data-k="panelTheme"><button data-v="site">Match site</button><button data-v="midnight">Midnight</button><button data-v="ocean">Ocean</button><button data-v="glass">Glass</button></div></div>
      <div class="sfa-pop-acts"><button type="button" class="sfa-btn" data-act="pgn">Export PGN</button><button type="button" class="sfa-btn" data-act="puzzles">Puzzles</button><button type="button" class="sfa-btn" data-act="stats">Stats</button></div>
    </div>`;
  document.documentElement.appendChild(dock);
  const $d = (s) => dock.querySelector(s);
  const sw = $d('#sfa-sw');
  sw.addEventListener('change', () => chrome.storage.sync.set({ enabled: sw.checked }));

  // options popover (the "…" and gear buttons), styled like Chess.com's popovers
  const pop = $d('.sfa-pop');
  function syncPop() {
    for (const seg of pop.querySelectorAll('.sfa-seg'))
      for (const b of seg.children) b.classList.toggle('sfa-on', isNaN(+b.dataset.v) ? b.dataset.v === settings[seg.dataset.k] : +b.dataset.v === +settings[seg.dataset.k]);
    $d('#sfa-sw4').checked = settings.hintMode === 'hint';
    $d('#sfa-sw5').checked = settings.hover !== false;
    $d('#sfa-sw2').checked = settings.explain !== false;
    $d('#sfa-sw3').checked = settings.threats !== false;
  }
  for (const b of dock.querySelectorAll('.sfa-menu-btn, .sfa-gear-btn'))
    b.addEventListener('click', (e) => { e.stopPropagation(); syncPop(); pop.hidden = !pop.hidden; });
  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('.sfa-seg button');
    if (b) chrome.storage.sync.set({ [b.parentNode.dataset.k]: isNaN(+b.dataset.v) ? b.dataset.v : +b.dataset.v });
    const a = e.target.closest('[data-act]');
    if (a && a.dataset.act === 'pgn') exportPgn();
    if (a && a.dataset.act === 'puzzles') chrome.runtime.sendMessage({ type: 'open-puzzles' }).catch(() => {});
    if (a && a.dataset.act === 'stats') chrome.runtime.sendMessage({ type: 'open-stats' }).catch(() => {});
  });
  $d('#sfa-sw4').addEventListener('change', (e) => chrome.storage.sync.set({ hintMode: e.target.checked ? 'hint' : 'full' }));
  $d('#sfa-sw5').addEventListener('change', (e) => chrome.storage.sync.set({ hover: e.target.checked }));
  $d('#sfa-sw2').addEventListener('change', (e) => chrome.storage.sync.set({ explain: e.target.checked }));
  $d('#sfa-sw3').addEventListener('change', (e) => chrome.storage.sync.set({ threats: e.target.checked }));
  document.addEventListener('click', (e) => { if (!pop.hidden && !dock.contains(e.target)) pop.hidden = true; }, true);

  // Analysis / Review tabs
  $d('.sfa-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('.sfa-tab');
    if (!t) return;
    if (view === 'openings' && t.dataset.v !== 'openings' && lp.opening) { lpReset(); render(); }
    view = t.dataset.v;
    dock.classList.toggle('sfa-view-coach', view === 'coach');
    dock.classList.toggle('sfa-view-explorer', view === 'explorer');
    dock.classList.toggle('sfa-view-openings', view === 'openings');
    if (view === 'coach') openCoach();
    if (view === 'explorer') { explorerPreview = null; renderExplorer(true); }
    if (view === 'openings') renderOpenings();
    for (const b of dock.querySelectorAll('.sfa-tab')) b.classList.toggle('sfa-on', b.dataset.v === view);
    if (!dock.contains(rvBox)) dock.insertBefore(rvBox, pop);
    renderReview();
    renderDock();
  });
  $d('.sfa-exp-db').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-db]');
    if (!b) return;
    explorerDb = b.dataset.db;
    chrome.storage.local.set({ sfaExplorerDb: explorerDb });
    for (const x of dock.querySelectorAll('.sfa-exp-db button')) x.classList.toggle('sfa-on', x === b);
    renderExplorer(true);
  });
  $d('.sfa-exp-body').addEventListener('click', (e) => {
    const r = e.target.closest('.sfa-exp-row[data-uci]');
    if (!r) return;
    explorerPreview = explorerPreview === r.dataset.uci ? null : r.dataset.uci;
    for (const x of dock.querySelectorAll('.sfa-exp-row')) x.classList.toggle('sfa-exp-on', x === r && explorerPreview);
    render();
  });
  // explanation box: "Show move" (hint mode) and the line player controls
  $d('.sfa-fb').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lp], [data-act]');
    if (!b) return;
    if (b.dataset.act === 'reveal') return reveal();
    const v = b.dataset.lp;
    if (v) { lp.manual = false; lp.opening = null; } // hand back from a running opening demo, if any
    if (v === 'first') lpStep(0);
    else if (v === 'prev') lpStep(lp.k - 1);
    else if (v === 'next') lpStep(lp.k + 1);
    else if (v === 'last') lpStep(99);
    else if (v === 'play') lpToggle();
  });

  // ---------------------------------------------------------------- Openings page
  // Styled and laid out like Chess.com's own openings library (chess.com/openings): a search box,
  // ECO-volume categories (A-E) when browsing, and a detail view with the opening's move list and
  // a "Play This Opening" button that steps the board through it the same way "Play the line"
  // already does for engine lines — ghost pieces + fading arrows over the real board, move by move.
  let opQuery = '', opSelected = null, opCatOpen = 'B', opSearchResults = [];
  $d('.sfa-op-q').addEventListener('input', (e) => { opQuery = e.target.value; renderOpenings(); });
  $d('.sfa-openings').addEventListener('click', (e) => {
    const back = e.target.closest('[data-act="op-back"]');
    if (back) { opSelected = null; if (lp.opening) { lpReset(); render(); } renderOpenings(); return; }
    const card = e.target.closest('[data-op-i]');
    if (card) {
      const src = card.dataset.opSrc === 'q' ? opSearchResults : MAIN_OPENINGS[card.dataset.opVol];
      opSelected = src && src[+card.dataset.opI];
      if (opSelected) renderOpenings();
      return;
    }
    const cat = e.target.closest('[data-op-cat]');
    if (cat) { opCatOpen = opCatOpen === cat.dataset.opCat ? null : cat.dataset.opCat; renderOpenings(); return; }
    const lpBtn = e.target.closest('[data-lp]');
    if (lpBtn && opSelected) {
      const v = lpBtn.dataset.lp;
      if (v === 'play') { lp.opening === opSelected ? lpToggle() : lpStartOpening(opSelected); }
      else if (lp.opening === opSelected) {
        if (v === 'first') lpStep(0);
        else if (v === 'prev') lpStep(lp.k - 1);
        else if (v === 'next') lpStep(lp.k + 1);
        else if (v === 'last') lpStep(99);
      }
      renderOpenings();
    }
  });

  // engine lines: the ▾ button on each line expands it, like Chess.com
  const expanded = new Set();
  $d('.sfa-lines').addEventListener('click', (e) => {
    const b = e.target.closest('.sfa-more');
    if (!b) return;
    const k = +b.dataset.k;
    expanded.has(k) ? expanded.delete(k) : expanded.add(k);
    lineSig = '';
    renderDock();
  });

  // Chess.com-style vertical evaluation bar, beside the board
  const ebar = document.createElement('div');
  ebar.id = 'sfa-evalbar';
  ebar.innerHTML = `<div class="sfa-eb-fill"><div class="sfa-eb-color sfa-eb-black"></div><div class="sfa-eb-color sfa-eb-draw"></div><div class="sfa-eb-color sfa-eb-white"></div></div><span class="sfa-eb-abbr"></span>`;
  document.documentElement.appendChild(ebar);

  // Tell the popup which Chess.com theme is active, so it can match it too.
  if (SITE === 'chesscom') {
    const sendTheme = () => {
      const h = document.documentElement, b = document.body;
      const light = h.classList.contains('light-mode') || (!h.classList.contains('dark-mode') && b && b.classList.contains('light-mode'));
      chrome.storage.local.set({ ccTheme: light ? 'light' : 'dark' });
    };
    sendTheme();
    new MutationObserver(sendTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    // Theme sync: Chess.com puts your whole Board & Pieces setup in --theme-* variables
    // (board image, piece set, square colours, highlight, background, sound set). Read them and
    // save them, so the panel, puzzles, stats and popup use exactly your Chess.com theme.
    let themeFp = '';
    const readTheme = () => {
      const cs = getComputedStyle(document.documentElement);
      const v = (n) => cs.getPropertyValue(n).trim();
      const url = (s) => { const m = /url\((['"]?)(.*?)\1\)/.exec(s || ''); return m && /^https?:/.test(m[2]) ? m[2] : ''; };
      const wp = url(v('--theme-piece-set-wp'));
      if (!wp) return;
      const pieces = {};
      for (const c of 'wb') for (const p of 'pnbrqk') pieces[c + p] = url(v(`--theme-piece-set-${c}${p}`));
      const snd = (n) => url(v(`--theme-sound-set-mp3-${n}`));
      const t = {
        sync: true,
        fp: v('--theme-fingerprint') || wp + v('--theme-board-style-image'),
        board: url(v('--theme-board-style-image')),
        preview: url(v('--theme-board-style-preview-image')),
        light: v('--theme-board-style-coordinate-color-light'),
        dark: v('--theme-board-style-coordinate-color-dark'),
        hl: v('--theme-board-style-highlight-color'),
        bg: v('--theme-background-color'),
        bgImg: url(v('--theme-background-image')),
        pieces,
        sounds: {
          move: snd('move-self'), opp: snd('move-opponent'), capture: snd('capture'), check: snd('move-check'),
          castle: snd('castle'), promote: snd('promote'), end: snd('game-end'), correct: snd('puzzle-correct'),
          wrong: snd('puzzle-wrong'), illegal: snd('illegal'), notify: snd('notify'), achievement: snd('achievement'),
        },
        at: Date.now(),
      };
      const fp = t.fp + '|' + t.light + t.dark + t.bg;
      if (fp === themeFp) return;
      themeFp = fp;
      chrome.storage.local.get({ sfaTheme: null }, (l) => {
        if (l.sfaTheme && l.sfaTheme.sync === false) t.sync = false; // you turned sync off in the popup
        chrome.storage.local.set({ sfaTheme: t });
      });
      applyDockTheme(t);
    };
    // changing Board & Pieces on Chess.com swaps a stylesheet, so watch <head> and check now and then
    readTheme();
    setTimeout(readTheme, 1500);
    new MutationObserver(() => { clearTimeout(readTheme.t); readTheme.t = setTimeout(readTheme, 300); })
      .observe(document.head || document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    setInterval(readTheme, 5000);
  }
  // The panel uses your board's highlight colour and square colours for its own accents.
  function applyDockTheme(t) {
    if (!t || t.sync === false) return;
    const s = document.documentElement.style;
    if (t.light) s.setProperty('--sfa-sq-l', t.light);
    if (t.dark) s.setProperty('--sfa-sq-d', t.dark);
    if (t.hl) s.setProperty('--sfa-sq-hl', t.hl);
    if (t.board) s.setProperty('--sfa-board-img', `url("${t.board}")`);
  }
  if (SITE !== 'chesscom') chrome.storage.local.get({ sfaTheme: null }, (l) => applyDockTheme(l.sfaTheme));

  // Where the panel sits: wherever you dragged it, otherwise left of the board, otherwise right of
  // it, otherwise the bottom-right corner.
  let dockPos = null;
  chrome.storage.local.get({ dockPos: null }, (l) => { dockPos = l.dockPos; });
  const nativeEvalBar = () => {
    const b = document.querySelector('wc-evaluation-bar, .evaluation-bar-bar, .board-layout-evaluation, .eval-gauge');
    return !!(b && b.getBoundingClientRect().width > 4);
  };

  function placeDock(r, barGap) {
    const w = dock.offsetWidth || 340, h = dock.offsetHeight || 220;
    let x, y;
    if (dockPos) {
      x = dockPos.x; y = dockPos.y;
    } else {
      const gap = 16 + barGap;
      y = r.top;
      if (r.left - w - gap >= 8) x = r.left - w - gap;
      else if (r.right + 16 + w <= innerWidth - 8) x = r.right + 16;
      else { x = innerWidth - w - 12; y = innerHeight - h - 12; }
    }
    x = Math.max(4, Math.min(innerWidth - w - 4, x));
    y = Math.max(4, Math.min(innerHeight - Math.min(h, 60), y));
    dock.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  // Drag the panel by its header; double-click the header to snap it back beside the board.
  (() => {
    const hd = $d('.sfa-hd');
    let drag = null;
    hd.addEventListener('pointerdown', (e) => {
      const r = dock.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      hd.setPointerCapture(e.pointerId);
      dock.classList.add('sfa-dragging');
    });
    hd.addEventListener('pointermove', (e) => {
      if (!drag) return;
      dockPos = { x: e.clientX - drag.dx, y: e.clientY - drag.dy };
      positionLayers();
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      dock.classList.remove('sfa-dragging');
      chrome.storage.local.set({ dockPos });
    };
    hd.addEventListener('pointerup', end);
    hd.addEventListener('pointercancel', end);
    hd.addEventListener('dblclick', () => {
      dockPos = null;
      chrome.storage.local.set({ dockPos: null });
      positionLayers();
    });
  })();

  function positionLayers() {
    const present = boardEl && document.contains(boardEl);
    const r = present ? boardEl.getBoundingClientRect() : null;
    const visible = r && r.width >= 50;
    const show = visible && settings.enabled;
    hintLayer.style.display = show ? '' : 'none';
    badgeLayer.style.display = show ? '' : 'none';
    fxLayer.style.display = show ? '' : 'none';
    boardSvg.style.display = show ? '' : 'none';

    const barOn = show && settings.showEval && pos && lines[1] && !nativeEvalBar();
    ebar.classList.toggle('sfa-on', !!barOn);
    if (barOn) {
      ebar.style.transform = `translate(${Math.round(r.left - 30 - 8)}px, ${Math.round(r.top)}px)`;
      ebar.style.height = Math.round(r.height) + 'px';
    }
    const dockOn = visible && settings.showEval;
    dock.classList.toggle('sfa-on', !!dockOn);
    if (dockOn) placeDock(r, barOn ? 38 : 0);
  }
  // On chess.com/lichess a board is basically always present, so this runs at a smooth 60fps.
  // On a generic page under a broad manifest match, most tabs will never have a board at all, so
  // once we've gone a couple of seconds without finding one we back off to an infrequent check
  // instead of spinning a rAF loop forever on every open tab -- and snap back to 60fps the moment
  // a board shows up.
  let idleSince = 0;
  (function loop() {
    positionLayers();
    if (anyMark()) syncPieceGlow();
    if (dimSquares.length || dimEls.length) syncDim();
    const present = boardEl && document.contains(boardEl);
    if (present || SITE !== 'generic') { idleSince = 0; requestAnimationFrame(loop); return; }
    if (!idleSince) idleSince = Date.now();
    if (Date.now() - idleSince > 3000) setTimeout(loop, 1500);
    else requestAnimationFrame(loop);
  })();

  // White's winning chances (0..100), same curve Lichess uses
  function winPct(cpWhite, mateWhite) {
    if (mateWhite !== null && mateWhite !== undefined) return mateWhite > 0 ? 100 : 0;
    const c = Math.max(-1000, Math.min(1000, cpWhite || 0));
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
  }
  function whiteScore(l, stm) {
    const s = stm === 'w' ? 1 : -1;
    return { cp: l.cp === null || l.cp === undefined ? null : l.cp * s, mate: l.mate === null || l.mate === undefined ? null : l.mate * s };
  }
  // Same formats Chess.com uses: "+0.17" / "-1.24" / "+M3" in the lines, "0.2" / "M3" on the bar.
  function scoreText(sc) {
    if (sc.mate !== null) return (sc.mate > 0 ? '+M' : '-M') + Math.abs(sc.mate);
    const v = (sc.cp || 0) / 100;
    return (v >= 0 ? '+' : '') + v.toFixed(2);
  }
  function scoreAbbr(sc) {
    if (sc.mate !== null) return 'M' + Math.abs(sc.mate);
    const a = Math.abs((sc.cp || 0) / 100);
    return a >= 10 ? a.toFixed(0) : a.toFixed(1);
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isNeg = (sc) => (sc.mate !== null ? sc.mate < 0 : (sc.cp || 0) < 0);

  // Engine line in Chess.com's markup: "2. Nf3 Nc6 3. Bb5 …"
  function pvHtml(fen, pv) {
    let g;
    try { g = new Chess(fen); } catch (_) { return ''; }
    const parts = fen.split(' ');
    let num = +parts[5] || 1, black = parts[1] === 'b';
    let out = '';
    for (let i = 0; i < pv.length && i < 24; i++) {
      let mv;
      try { mv = g.move({ from: pv[i].slice(0, 2), to: pv[i].slice(2, 4), promotion: pv[i][4] }); } catch (_) { mv = null; }
      if (!mv) break;
      const pre = !black ? `<span class="sfa-num">${num}.</span> ` : i === 0 ? `<span class="sfa-num">${num}...</span> ` : '';
      out += `<span class="sfa-node">${pre}<span class="sfa-mv">${esc(mv.san)}</span> </span>`;
      if (black) num++;
      black = !black;
    }
    return out;
  }

  function renderEvalBar(sc) {
    const pct = winPct(sc.cp, sc.mate);
    ebar.classList.toggle('sfa-flipped', flipped);
    ebar.querySelector('.sfa-eb-white').style.transform = `translate3d(0, ${(100 - pct).toFixed(2)}%, 0)`;
    const ab = ebar.querySelector('.sfa-eb-abbr');
    ab.textContent = scoreAbbr(sc);
    ab.className = 'sfa-eb-abbr ' + (isNeg(sc) ? 'sfa-eb-light' : 'sfa-eb-dark');
    // a big swing makes the bar flash
    if (renderEvalBar.last != null && Math.abs(pct - renderEvalBar.last) >= 18) {
      ebar.classList.remove('sfa-eb-swing'); void ebar.offsetWidth; ebar.classList.add('sfa-eb-swing');
      if (settings.fxSound !== false && globalThis.SFA_SFX) globalThis.SFA_SFX.play('swing');
    }
    renderEvalBar.last = pct;
  }

  // ---- why the best move is best
  let expl = null, explKey = '';
  function updateExplanation() {
    const best = lines[1];
    if (!pos || !best || !best.pv || !best.pv[0] || !Explain) { expl = null; explKey = ''; return; }
    // wait for a reasonably deep search before explaining, so the text doesn't flicker
    const ready = best.depth >= Math.min(10, settings.depth) || searchDone;
    if (!ready) { expl = null; return; }
    const l2 = lines[2];
    const key = [pos.fen, best.pv.slice(0, 8).join(''), best.cp, best.mate, l2 && l2.pv && l2.pv[0], l2 && l2.cp, l2 && l2.mate].join('|');
    if (key === explKey) return;
    explKey = key;
    try { expl = Explain.explain(pos.fen, lines, { openings: OPENINGS }); } catch (_) { expl = null; }
    if (expl && Tactics) { try { expl.tags = Tactics.detect(pos.fen, best.pv[0]); } catch (_) { expl.tags = []; } }
  }

  let lineSig = '', fbSig = '', ecoSig = '';
  function skeleton(n) {
    let h = '';
    for (let i = 0; i < n; i++) h += '<div class="sfa-line sfa-thinking"><i class="sfa-sk-score"></i><i class="sfa-sk-line"></i></div>';
    return h;
  }
  // ---------------------------------------------------------------- Coach (built-in AI chat)
  let coachFrame = null, coachSig = '';
  function openCoach() {
    if (coachFrame) return postCoach(true);
    coachFrame = document.createElement('iframe');
    coachFrame.src = chrome.runtime.getURL('ai.html');
    coachFrame.allow = 'language-model';
    coachFrame.addEventListener('load', () => postCoach(true));
    $d('.sfa-coach').appendChild(coachFrame);
  }
  function postCoach(force) {
    if (!coachFrame || !coachFrame.contentWindow || !pos) return;
    const sig = pos.fen + '|' + (lines[1] ? lines[1].depth : 0);
    if (!force && sig === coachSig) return;
    coachSig = sig;
    let opening = '';
    try { const op = OPENINGS[pos.fen.split(' ').slice(0, 3).join(' ')]; if (op) opening = op[1]; } catch (_) {}
    coachFrame.contentWindow.postMessage({ sfaCoach: 'context', ctx: { fen: pos.fen, lines: JSON.parse(JSON.stringify(lines)), opening, source: location.hostname } }, '*');
  }

  // ---------------------------------------------------------------- Openings page
  function sanPairsHtml(moves, activeIdx) {
    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const num = i / 2 + 1, w = moves[i], b = moves[i + 1];
      html += `<span class="sfa-op-pair"><b>${num}.</b> <span class="sfa-op-mv${activeIdx === i ? ' sfa-op-mv-on' : ''}">${esc(w)}</span>` +
        (b != null ? ` <span class="sfa-op-mv${activeIdx === i + 1 ? ' sfa-op-mv-on' : ''}">${esc(b)}</span>` : '') + `</span>`;
    }
    return html;
  }
  function opCard(o, i, src, vol) {
    return `<button type="button" class="sfa-op-card" data-op-i="${i}" data-op-src="${src}"${vol ? ` data-op-vol="${vol}"` : ''}>` +
      `<span class="sfa-op-card-eco">${esc(o.eco)}</span><span class="sfa-op-card-name">${esc(o.name)}</span>` +
      `<span class="sfa-op-card-mv">${esc(o.moves.slice(0, 4).join(' '))}${o.moves.length > 4 ? '…' : ''}</span></button>`;
  }
  function openingsHtml() {
    if (opSelected) {
      const o = opSelected;
      const playing = lp.opening === o;
      const atStart = !playing || !lp.k;
      const n = o.moves.length;
      const mvTxt = playing ? `${lp.k} / ${n}` : `Play This Opening (${n} move${n === 1 ? '' : 's'})`;
      return `<div class="sfa-op-detail">` +
        `<div class="sfa-op-dhead"><button type="button" class="sfa-op-back" data-act="op-back">${ICON_BACK}</button>` +
        `<div><h2>${esc(o.name)}</h2><span class="sfa-op-eco-badge">${esc(o.eco)}</span></div></div>` +
        `<div class="sfa-op-moves">${sanPairsHtml(o.moves, playing ? lp.k - 1 : -1)}</div>` +
        `<div class="sfa-lp sfa-op-lp">` +
        `<button type="button" data-lp="first" title="Back to the start" ${atStart ? 'disabled' : ''}>⏮</button>` +
        `<button type="button" data-lp="prev" title="Previous move" ${atStart ? 'disabled' : ''}>◀</button>` +
        `<button type="button" data-lp="play" class="sfa-lp-play" title="Play This Opening">${playing && lp.timer ? '❚❚' : '▶'}</button>` +
        `<button type="button" data-lp="next" title="Next move" ${playing && lp.k >= n ? 'disabled' : ''}>▶▏</button>` +
        `<button type="button" data-lp="last" title="End of line" ${playing && lp.k >= n ? 'disabled' : ''}>⏭</button>` +
        `<span class="sfa-lp-k">${mvTxt}</span></div>` +
        (playing ? '' : `<p class="sfa-op-hint">Plays the moves out on the board for you, one at a time — ghosted pieces and arrows, just like the line player on the Analysis tab.</p>`) +
        `</div>`;
    }
    const q = opQuery.trim();
    if (q) {
      const ql = q.toLowerCase();
      const ecoMode = /^[a-e]\d{0,2}$/i.test(ql);
      const out = [];
      for (const o of ALL_OPENINGS) {
        if (ecoMode ? o.eco.toLowerCase().startsWith(ql) : o.name.toLowerCase().includes(ql)) { out.push(o); if (out.length >= 100) break; }
      }
      opSearchResults = out;
      return `<div class="sfa-op-results">` + (out.length
        ? out.map((o, i) => opCard(o, i, 'q')).join('')
        : `<div class="sfa-exp-empty">No openings match "${esc(q)}".</div>`) + `</div>`;
    }
    let html = '<div class="sfa-op-cats">';
    for (const vol of ['A', 'B', 'C', 'D', 'E']) {
      const list = MAIN_OPENINGS[vol] || [];
      const open = opCatOpen === vol;
      html += `<div class="sfa-op-cat${open ? ' sfa-op-cat-open' : ''}"><button type="button" class="sfa-op-cat-hd" data-op-cat="${vol}">` +
        `<span class="sfa-op-cat-vol">${vol}</span><span class="sfa-op-cat-label">${esc(ECO_VOL_LABEL[vol])}</span><span class="sfa-op-cat-n">${list.length}</span>${ICON_CARET}</button>` +
        (open ? `<div class="sfa-op-grid">${list.map((o, i) => opCard(o, i, 'vol', vol)).join('')}</div>` : '') + `</div>`;
    }
    html += '</div>';
    return html;
  }
  function renderOpenings() {
    $d('.sfa-op-body').innerHTML = openingsHtml();
    $d('.sfa-op-search').style.display = opSelected ? 'none' : '';
  }

  function renderDock() {
    postCoach(false);
    sw.checked = !!settings.enabled;
    for (const t of ['midnight', 'glass', 'ocean']) dock.classList.toggle('sfa-theme-' + t, settings.panelTheme === t);
    if (!pop.hidden) syncPop();
    const best = lines[1];
    const shown = settings.multipv || 1;
    const timing = best ? moveTimingVerdict() : null;
    const timingTxt = timing === 'settled' ? ' · ✅ good time to move' : timing === 'shifting' ? ' · 🤔 still shifting — worth more time' : '';
    const ratedTxt = settings.hintMode === 'rated' ? ` · 🎯 ~${settings.hintElo || 1200}-rated move` : '';
    const regretTxt = regretThisGame > 0 ? ` · 😬 ${regretThisGame} regret move${regretThisGame === 1 ? '' : 's'}` : '';
    $d('.sfa-opts-depth').textContent = !settings.enabled ? 'Engine off' : `depth=${best ? best.depth : 0} | ${engineName}${timingTxt}${ratedTxt}${regretTxt}`;
    dock.classList.toggle('sfa-off', !settings.enabled);
    broadcastLive(best);

    // blunder guard alert — shown above every tab, since it needs to be seen whatever you're looking at
    const ba = $d('.sfa-bg-alert');
    if (blunderAlert) {
      ba.hidden = false;
      ba.innerHTML = `<div><b>⚠ Blunder — lost ${blunderAlert.lossPct}% win chance</b><span>You played <em>${esc(blunderAlert.playedSan)}</em>; ${esc(blunderAlert.bestSan)} kept your position.</span></div><button type="button" class="sfa-bg-x" data-act="bgdismiss" aria-label="Dismiss">✕</button>`;
    } else if (!ba.hidden) { ba.hidden = true; ba.innerHTML = ''; }

    // engine lines
    const box = $d('.sfa-lines');
    let html;
    if (!settings.enabled || !pos) html = '';
    else if (!best) html = searchDone ? '<div class="sfa-line sfa-line-msg">Game over</div>' : skeleton(shown);
    else {
      html = '';
      if (clockNote) html += `<div class="sfa-clock">${esc(clockNote)}</div>`;
      for (let k = 1; k <= shown; k++) {
        const l = lines[k];
        if (!l || !l.pv || !l.pv[0]) { html += skeleton(1); continue; }
        const sc = whiteScore(l, pos.stm);
        html += `<div class="sfa-line${expanded.has(k) ? ' sfa-expanded' : ''}"><span class="sfa-score${isNeg(sc) ? ' sfa-score-neg' : ''}">${scoreText(sc)}</span>${pvHtml(pos.fen, l.pv)}` +
          `<button type="button" class="sfa-more${expanded.has(k) ? ' sfa-inverted' : ''}" data-k="${k}" aria-label="Show More">${ICON_CARET}</button></div>`;
      }
    }
    if (html !== lineSig) { box.innerHTML = html; lineSig = html; }
    if (best) renderEvalBar(whiteScore(best, pos.stm));

    // explanation (Chess.com Game Review style)
    const fb = $d('.sfa-fb');
    let fbHtml = '';
    if (settings.enabled && pos && hintHidden() && best) {
      const p = (() => { try { return new Chess(pos.fen).get(best.pv[0].slice(0, 2)); } catch (_) { return null; } })();
      const pn = p ? { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[p.type] : 'piece';
      fbHtml = `<div class="sfa-fb-head"><span class="sfa-fb-icon">${CLASS_ICON.best}</span><span class="sfa-fb-title" style="color:${CLASS_COLOR.best}">Find the best move</span></div>` +
        `<p class="sfa-fb-text">Hint: move your ${pn}. It's outlined on the board.</p>` +
        `<button type="button" class="sfa-btn sfa-btn-primary sfa-btn-sm" data-act="reveal">Show Move</button>`;
    } else if (settings.enabled && pos && settings.explain !== false) {
      if (expl) {
        const sc = whiteScore(lines[1], pos.stm);
        fbHtml =
          `<div class="sfa-fb-head"><span class="sfa-fb-icon">${CLASS_ICON[expl.cls]}</span>` +
          `<span class="sfa-fb-title" style="color:${CLASS_COLOR[expl.cls]}">${esc(expl.title)}</span>` +
          `<span class="sfa-score sfa-fb-score${isNeg(sc) ? ' sfa-score-neg' : ''}">${scoreText(sc)}</span></div>` +
          `<p class="sfa-fb-text">${esc(expl.text)}</p>` +
          (expl.tags && expl.tags.length ? `<div class="sfa-fb-tags">${expl.tags.map((t) => `<span class="sfa-tag" title="${esc(Tactics.LABEL[t] || t)}">${Tactics.ICON[t] || ''} ${esc(Tactics.LABEL[t] || t)}</span>`).join('')}</div>` : '') +
          ((() => { const bs = topBlindSpot(); return bs && expl.tags && expl.tags.includes(bs) ? `<p class="sfa-fb-blindspot">⚠️ You've missed a <b>${esc(Tactics.LABEL[bs] || bs)}</b> like this ${mistakePatterns[bs]} times before — look carefully here.</p>` : ''; })());
        const n = lp.k ? lp.pv.length : (lines[1].pv || []).length;
        if (n > 1) {
          const mvTxt = lp.k ? `${lp.k} / ${n}` : `Play the line (${Math.min(n, 16)} moves)`;
          fbHtml += `<div class="sfa-lp">` +
            `<button type="button" data-lp="first" title="Back to the position" ${lp.k ? '' : 'disabled'}>⏮</button>` +
            `<button type="button" data-lp="prev" title="Previous move" ${lp.k ? '' : 'disabled'}>◀</button>` +
            `<button type="button" data-lp="play" class="sfa-lp-play" title="Play the line">${lp.timer ? '❚❚' : '▶'}</button>` +
            `<button type="button" data-lp="next" title="Next move">▶▏</button>` +
            `<button type="button" data-lp="last" title="End of line">⏭</button>` +
            `<span class="sfa-lp-k">${mvTxt}</span></div>`;
        }
      } else if (best || !searchDone) {
        fbHtml = '<div class="sfa-fb-head"><i class="sfa-sk-icon"></i><i class="sfa-sk-title"></i></div><i class="sfa-sk-text"></i><i class="sfa-sk-text sfa-sk-short"></i>';
      }
    }
    if (fbHtml !== fbSig) { fb.innerHTML = fbHtml; fbSig = fbHtml; fb.classList.toggle('sfa-fb-new', !!expl); }

    // opening name bar
    const eco = settings.enabled && pos && openingName ? openingName : '';
    const tr = settings.enabled && pos ? trainerHtml() : '';
    if (eco + tr !== ecoSig) {
      $d('.sfa-eco-name').textContent = eco || (tr ? 'Opening trainer' : '');
      $d('.sfa-trainer').innerHTML = tr;
      ecoSig = eco + tr;
    }
    $d('.sfa-eco').style.display = eco || tr ? '' : 'none';
    $d('.sfa-trainer').style.display = tr ? '' : 'none';
    // threat, tablebase and repertoire rows
    const xh = settings.enabled && pos ? extraHtml() : '';
    if (xh !== extraSig) { $d('.sfa-extra').innerHTML = xh; extraSig = xh; }
    $d('.sfa-extra').style.display = xh ? '' : 'none';
    if (view === 'review') renderReview();
    if (view === 'openings') renderOpenings();
  }

  // ================================================================ v7 features
  let extraSig = '';
  const sideName = (c) => (c === 'w' ? 'White' : 'Black');
  const countPieces = (fen) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
  // ---- threat view: what would the opponent do if it were their move?
  let threat = null, threatFen = '';
  function cpOf(l) { return l.mate !== null && l.mate !== undefined ? (l.mate > 0 ? 10000 - l.mate : -10000 - l.mate) : l.cp || 0; }
  async function maybeThreat() {
    if (settings.threats === false || !pos || threatFen === pos.fen) return;
    const best = lines[1];
    if (!best || !(searchDone || best.depth >= Math.min(14, settings.depth))) return;
    const fen = pos.fen;
    threatFen = fen; threat = null;
    let g; try { g = new Chess(fen); } catch (_) { return; }
    if (g.inCheck() || g.isGameOver()) return;
    const f = fen.split(' ');
    f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-';
    const nf = f.join(' ');
    try { new Chess(nf); } catch (_) { return; }
    const r = await runJob({ fen: nf, depth: 10, multipv: 1, timeout: 8000 });
    if (!pos || pos.fen !== fen || !r || !r.lines || !r.lines[1] || !r.lines[1].pv || !r.lines[1].pv[0]) return;
    const t = r.lines[1], now = -cpOf(best), gain = cpOf(t) - now;
    if (gain < 120 && !(t.mate > 0)) { render(); return; }
    threat = { fen, uci: t.pv[0], san: uciToSan(nf, t.pv[0]), gain, mate: t.mate > 0 ? t.mate : null, by: f[1] };
    render();
  }
  // ---- endgame tablebase (7 pieces or fewer, no castling)
  const tbCache = new Map();
  function maybeTablebase() {
    if (!pos || countPieces(pos.fen) > 7 || pos.fen.split(' ')[2] !== '-' || tbCache.has(pos.fen)) return;
    const fen = pos.fen;
    tbCache.set(fen, null);
    chrome.runtime.sendMessage({ type: 'tablebase', fen }).then((r) => {
      if (r && r.ok && r.data) { tbCache.set(fen, r.data); if (pos && pos.fen === fen) renderDock(); }
    }).catch(() => {});
  }
  // ---- repertoire: moves you want to play, saved per position
  let repBook = {}, repWarn = null, lastPosFen = '';
  chrome.storage.local.get({ sfaRep: {} }, (l) => { repBook = l.sfaRep || {}; });
  // your historical tactical blind spots, loaded once and kept live, so the panel can flag a mistake
  // you're about to repeat ("you've missed forks like this before")
  let mistakePatterns = {};
  chrome.storage.local.get({ sfaMistakePatterns: {} }, (l) => { mistakePatterns = l.sfaMistakePatterns || {}; });
  chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && c.sfaMistakePatterns) mistakePatterns = c.sfaMistakePatterns.newValue || {}; });
  function topBlindSpot() {
    const ks = Object.keys(mistakePatterns).sort((a, b) => mistakePatterns[b] - mistakePatterns[a]);
    return ks.length && mistakePatterns[ks[0]] >= 3 ? ks[0] : null;
  }
  chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && c.sfaRep) { repBook = c.sfaRep.newValue || {}; extraSig = ''; renderDock(); } });
  function playedBetween(a, b) {
    try {
      const g = new Chess(a), want = b.split(' ').slice(0, 2).join(' ');
      for (const m of g.moves({ verbose: true })) { g.move(m); const hit = g.fen().split(' ').slice(0, 2).join(' ') === want; g.undo(); if (hit) return m.san; }
    } catch (_) {}
    return null;
  }
  function moveFromTo(a, b) {
    try {
      const g = new Chess(a), want = b.split(' ').slice(0, 2).join(' ');
      for (const m of g.moves({ verbose: true })) { g.move(m); const hit = g.fen().split(' ').slice(0, 2).join(' ') === want; g.undo(); if (hit) return m; }
    } catch (_) {}
    return null;
  }
  // ---------------------------------------------------------------- post-move regret counter
  // If you hovered a square (Hover Preview) that the engine graded as a mistake/blunder, then
  // went ahead and played that exact move anyway, that's a "regret" move: you'd already been
  // shown it was bad. This can only be caught live (it depends on what you actually hovered over
  // this session), so it's tracked here rather than being derivable from a post-game Game Review.
  let regretCount = 0, regretThisGame = 0;
  chrome.storage.local.get({ sfaRegretCount: 0 }, (l) => { regretCount = l.sfaRegretCount || 0; });
  function bumpRegret() {
    regretCount++; regretThisGame++;
    chrome.storage.local.set({ sfaRegretCount: regretCount });
  }
  function checkRegret(prevFen, mv) {
    if (!mv) return;
    const cached = hov.cache.get(prevFen + mv.from);
    if (!cached || !cached.length) return;
    const uci = mv.from + mv.to + (mv.promotion || '');
    const played = cached.find((l) => l.pv && l.pv[0] && l.pv[0].slice(0, 4) === uci.slice(0, 4));
    if (!played) return;
    const top = Math.max(...cached.map(stmWin));
    if (top - stmWin(played) >= 10) bumpRegret();
  }
  // Judges the move you just made, the instant the post-move search is deep enough to trust —
  // this can only ever run after the move has already gone to the board (and the opponent/server),
  // since the site owns the board; it's a fast "you should know right now" alert, not a block.
  let blunderDismiss = 0;
  function judgeBlunderGuard() {
    const g = pendingGuard;
    pendingGuard = null;
    if (!g || !lines[1] || !pos) return;
    const postWinForMover = 100 - stmWin(lines[1]);
    const lossPct = g.preWin - postWinForMover;
    if (settings.commentary === 'all') {
      const san = playedBetween(g.fenBefore, pos.fen);
      if (san) {
        const best = uciToSan(g.fenBefore, g.bestPv);
        const cls = san === best ? 'best' : lossPct < 2 ? 'excellent' : lossPct < 5 ? 'good' : lossPct < 10 ? 'inaccuracy' : lossPct < 20 ? 'mistake' : 'blunder';
        commentate(cls, san);
      }
    }
    if (lossPct < BLUNDER_GUARD_LOSS) return;
    const playedSan = playedBetween(g.fenBefore, pos.fen);
    const bestSan = uciToSan(g.fenBefore, g.bestPv);
    if (!playedSan || playedSan === bestSan) return; // same move as best — not actually a blunder
    blunderAlert = { lossPct: Math.round(lossPct), bestSan, playedSan };
    chime('blunder');
    if (settings.commentary !== 'all') speakBlunder(blunderAlert); // commentary mode already spoke for this move above
    clearTimeout(blunderDismiss);
    blunderDismiss = setTimeout(() => { blunderAlert = null; render(); }, 9000);
    render();
  }
  function trackRepertoire() {
    if (!pos || pos.fen === lastPosFen) return;
    const prev = lastPosFen;
    lastPosFen = pos.fen;
    repWarn = null;
    const e = prev && repBook[bookKey(prev)];
    if (!e || !e.m.length) return;
    const san = playedBetween(prev, pos.fen);
    if (san && !e.m.includes(san) && e.c === stmOf(prev)) repWarn = { san, want: e.m };
  }
  function saveRep(san) {
    const k = bookKey(pos.fen), e = repBook[k] || { m: [], c: pos.stm, name: openingName || '' };
    if (!e.m.includes(san)) e.m.push(san);
    repBook = { ...repBook, [k]: e };
    chrome.storage.local.set({ sfaRep: repBook });
  }
  function extraHtml() {
    let h = '';
    if (commentaryLine && Date.now() - commentaryLine.t < 7000) {
      h += `<div class="sfa-x sfa-x-commentary"><span class="sfa-x-ic">${CLASS_ICON[commentaryLine.cls] || '🎙️'}</span><div><b>${esc(commentaryLine.playedSan || '')}</b><span>${esc(commentaryLine.text)}</span></div></div>`;
    }
    if (scoutCard) {
      const rec = `${scoutCard.wins}W ${scoutCard.losses}L${scoutCard.draws ? ` ${scoutCard.draws}D` : ''}`;
      const accTxt = scoutCard.avgAcc != null ? ` · your avg accuracy ${scoutCard.avgAcc.toFixed(1)}` : '';
      const openTxt = scoutCard.topOpening ? ` · most seen: ${esc(scoutCard.topOpening)}` : '';
      const timeTxt = scoutCard.lowTimeRate != null && scoutCard.lowTimeRate >= 35 ? ` · ${scoutCard.lowTimeRate}% of your low-time moves vs. them have slipped — worth slowing down` : '';
      h += `<div class="sfa-x sfa-x-scout"><span class="sfa-x-ic">🔎</span><div><b>Scouting: ${esc(scoutCard.name)}</b><span>${scoutCard.games} game${scoutCard.games === 1 ? '' : 's'} before — ${rec}${accTxt}${openTxt}${timeTxt}</span></div></div>`;
    }
    if (threat && threat.fen === pos.fen && settings.threats !== false) {
      const what = threat.mate ? `mate in ${threat.mate}` : `about ${(threat.gain / 100).toFixed(1)} pawns`;
      h += `<div class="sfa-x sfa-x-threat"><span class="sfa-x-ic">⚠</span><div><b>Threat</b><span>${sideName(threat.by)} threatens <em>${esc(threat.san)}</em>, worth ${what} if you ignore it.</span></div></div>`;
    }
    const tb = tbCache.get(pos.fen);
    if (tb && tb.category) {
      const me = sideName(pos.stm), them = sideName(pos.stm === 'w' ? 'b' : 'w');
      const cat = { win: `${me} wins`, loss: `${them} wins`, draw: 'Draw', 'cursed-win': 'Draw (50-move rule)', 'blessed-loss': 'Draw (50-move rule)', 'maybe-win': `${me} probably wins`, 'maybe-loss': `${them} probably wins` }[tb.category] || tb.category;
      const dist = tb.dtm ? ` · mate in ${Math.abs(Math.ceil(tb.dtm / 2))}` : tb.dtz ? ` · ${Math.abs(tb.dtz)} moves to reset` : '';
      const bm = tb.moves && tb.moves[0] ? `Perfect play: <em>${esc(tb.moves[0].san)}</em>` : '';
      h += `<div class="sfa-x sfa-x-tb"><span class="sfa-x-ic">♜</span><div><b>Tablebase · ${esc(cat)}${dist}</b><span>${bm || 'Solved position.'}</span></div></div>`;
    }
    if (repWarn) h += `<div class="sfa-x sfa-x-warn"><span class="sfa-x-ic">📘</span><div><b>Left your repertoire</b><span>You played <em>${esc(repWarn.san)}</em>; your line is <em>${esc(repWarn.want.join(', '))}</em>.</span></div></div>`;
    const e = repBook[bookKey(pos.fen)];
    const best = lines[1] && lines[1].pv && lines[1].pv[0] ? uciToSan(pos.fen, lines[1].pv[0]) : '';
    if (e && e.m.length) h += `<div class="sfa-x sfa-x-rep"><span class="sfa-x-ic">📘</span><div><b>Your repertoire</b><span>${e.m.map((m) => `<em>${esc(m)}</em>`).join(' · ')}</span></div>${best && !e.m.includes(best) ? `<button type="button" class="sfa-x-btn" data-rep="${esc(best)}">＋ ${esc(best)}</button>` : ''}</div>`;
    else if (best && countPieces(pos.fen) > 20) h += `<div class="sfa-x sfa-x-add"><button type="button" class="sfa-x-btn" data-rep="${esc(best)}">＋ Add ${esc(best)} to my repertoire</button></div>`;
    return h;
  }
  dock.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rep]');
    if (b && pos) { e.stopPropagation(); saveRep(b.dataset.rep); }
    if (e.target.closest('[data-act="bgdismiss"]')) { e.stopPropagation(); clearTimeout(blunderDismiss); blunderAlert = null; renderDock(); }
  });

  // ================================================================ v6 features
  // ---------------------------------------------------------------- extra engine jobs
  // Game review and the hover preview need their own searches. They run one at a time; the live
  // search pauses while they run and picks up again after (keeping the depth it had reached).
  let jobSeq = 0, jobActive = null, liveWaiting = false;
  const jobQueue = [];
  function runJob(opts) {
    return new Promise((res) => { jobQueue.push({ opts, res }); pumpJobs(); });
  }
  function pumpJobs() {
    if (jobActive) return;
    if (!jobQueue.length) { if (liveWaiting) resumeLive(); return; }
    const { opts, res } = jobQueue.shift();
    const id = ++jobSeq;
    if (pos && !searchDone) liveWaiting = true;
    jobActive = { id, lines: {}, res, timer: setTimeout(() => finishJob(id, null), opts.timeout || 25000) };
    chrome.runtime
      .sendMessage({ type: 'analyze', reqId: -1, job: id, fen: opts.fen, depth: opts.depth, multipv: opts.multipv || 1, searchmoves: opts.searchmoves || null })
      .catch(() => finishJob(id, null));
  }
  function finishJob(id, best) {
    if (!jobActive || jobActive.id !== id) return;
    clearTimeout(jobActive.timer);
    const j = jobActive;
    jobActive = null;
    j.res({ lines: j.lines, best });
    pumpJobs();
  }
  function onJobMessage(msg) {
    if (!jobActive || msg.job !== jobActive.id) return;
    if (msg.type === 'engine-info') jobActive.lines[msg.multipv] = { depth: msg.depth, cp: msg.cp, mate: msg.mate, pv: msg.pv };
    else if (msg.type === 'engine-best') finishJob(msg.job, msg.best);
  }
  const engineBusy = () => !!(jobActive || jobQueue.length);
  // Style-based natural-move picks need more real candidate lines to choose among than the
  // panel displays, since there's no Explorer data to fall back on for those styles.
  function liveMultipv() {
    const base = Math.max(2, settings.multipv || 1);
    const mode = settings.arrowMode || 'both';
    let n = base;
    if (mode !== 'best' && settings.naturalStyle && settings.naturalStyle !== 'popular') n = Math.max(n, 4);
    // the rating-matched picker needs a handful of real candidate lines to choose among, not just the top one
    if (settings.hintMode === 'rated') n = Math.max(n, 5);
    return n;
  }
  function resumeLive() {
    liveWaiting = false;
    if (!pos || searchDone || !settings.enabled) return;
    chrome.runtime
      .sendMessage({ type: 'analyze', reqId, fen: pos.fen, depth: settings.depth, multipv: liveMultipv() })
      .catch(() => {});
  }

  // ---------------------------------------------------------------- helpers
  const RC = { brilliant: '#26c2a3', great: '#749bbf', best: '#81b64c', excellent: '#96bc4b', good: '#96af8b', book: '#a88865', inaccuracy: '#f7c631', mistake: '#ffa459', miss: '#ff7769', blunder: '#fa412d' };
  const RL = { brilliant: 'Brilliant', great: 'Great', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', inaccuracy: 'Inaccuracy', mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder' };
  const RORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const glyph = (c, inner) => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="${c}"/>${inner}</svg>`;
  const RICON = {
    ...CLASS_ICON,
    excellent: glyph(RC.excellent, '<path fill="#fff" d="M7 11h2.6v7H7zM10.6 18v-7.2l3-4.6c.4-.6 1.5-.4 1.6.4l-.6 3.7h3.4c.9 0 1.5.9 1.2 1.7l-1.9 5c-.2.6-.8 1-1.4 1z"/>'),
    good: glyph(RC.good, '<path fill="#fff" d="M10.2 16.6 6.4 12.8l1.6-1.6 2.2 2.2 5.8-5.8 1.6 1.6z"/>'),
    inaccuracy: glyph(RC.inaccuracy, ICON_TXT('?!', 12)),
    mistake: glyph(RC.mistake, ICON_TXT('?', 12)),
    miss: glyph(RC.miss, '<path fill="#fff" d="M8.2 6.8 12 10.6l3.8-3.8 1.4 1.4-3.8 3.8 3.8 3.8-1.4 1.4-3.8-3.8-3.8 3.8-1.4-1.4 3.8-3.8-3.8-3.8z"/>'),
    blunder: glyph(RC.blunder, ICON_TXT('??', 12)),
  };
  const stmOf = (fen) => fen.split(' ')[1];
  const bookKey = (fen) => fen.split(' ').slice(0, 3).join(' ');
  // winning chances (0..100) for the side to move, from an engine line
  function stmWin(l) {
    if (!l) return 50;
    if (l.mate !== null && l.mate !== undefined) return l.mate > 0 ? 100 : 0;
    return winPct(l.cp, null);
  }
  function bestColorFor(cls) {
    if (settings.bestColor) return settings.bestColor;
    const pal = PALETTES[settings.arrowTheme];
    if (pal && cls !== 'brilliant' && cls !== 'great') return pal[0];
    return CLASS_COLOR[cls === 'book' ? 'best' : cls || 'best'];
  }
  // the image of a piece of this colour and type, borrowed from the board (so it matches your piece set)
  const imgCache = {};
  function pieceImageFor(color, type) {
    if (!boardEl) return '';
    let el = null;
    if (SITE === 'chesscom') el = boardEl.querySelector('.piece.' + color + type);
    else el = boardEl.querySelector(`piece.${color === 'w' ? 'white' : 'black'}.${{ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[type]}`);
    const bg = el ? getComputedStyle(el).backgroundImage : '';
    if (bg && bg !== 'none') return (imgCache[color + type] = bg);
    if (imgCache[color + type]) return imgCache[color + type];
    return SITE === 'chesscom'
      ? `url("https://images.chesscomfiles.com/chess-themes/pieces/neo/150/${color}${type}.png")`
      : `url("https://lichess1.org/assets/piece/cburnett/${color}${type.toUpperCase()}.svg")`;
  }
  function squareAt(x, y) {
    if (!boardEl) return null;
    const r = boardEl.getBoundingClientRect();
    if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return null;
    let f = Math.floor(((x - r.left) / r.width) * 8), rk = 7 - Math.floor(((y - r.top) / r.height) * 8);
    if (flipped) { f = 7 - f; rk = 7 - rk; }
    return FILES[f] + (rk + 1);
  }
  // moves of the game on the page, with every position (needs the site's move list)
  function gameData() {
    const sans = readMoveList();
    const g = new Chess();
    const fens = [g.fen()], moves = [];
    for (const san of sans) {
      let m = null;
      try { m = g.move(san, { strict: false }); } catch (_) { m = null; }
      if (!m) break;
      moves.push({ san: m.san, uci: m.from + m.to + (m.promotion || ''), color: m.color });
      fens.push(g.fen());
    }
    return { fens, moves };
  }

  // ---------------------------------------------------------------- an extra layer above the pieces
  function ensureFxLayer() {
    if (!boardEl) return false;
    if (fxLayer.parentNode !== boardEl || boardEl.lastElementChild !== fxLayer) {
      try { boardEl.appendChild(fxLayer); } catch (_) { return false; }
    }
    return true;
  }
  // dimmed site pieces (the line player fades the pieces that have moved away)
  function syncDim() {
    const want = settings.enabled ? dimSquares.map(pieceElAt).filter(Boolean) : [];
    for (const el of dimEls) if (!want.includes(el)) el.classList.remove('sfa-piece-dim');
    for (const el of want) if (!el.classList.contains('sfa-piece-dim')) el.classList.add('sfa-piece-dim');
    dimEls = want;
  }

  // ---------------------------------------------------------------- commentary mode
  // Original flavor-text banks per style, keyed by the same move-quality buckets Game Review
  // uses. No real commentator is named or imitated — these are just different voices for the
  // same underlying judgment the engine already makes.
  const FLAVOR = {
    classic: {
      best: ["The best move on the board.", "Right on the top engine choice."],
      excellent: ["Excellent — barely off the top choice.", "Very precise."],
      good: ["A solid, reasonable move.", "Keeps things balanced."],
      inaccuracy: ["A slight inaccuracy there.", "That wasn't quite the most precise option."],
      mistake: ["That's a mistake — some advantage slips away.", "This gives some of it back."],
      blunder: ["A blunder — that changes the evaluation a lot.", "That one really hurts."],
    },
    dramatic: {
      best: ["Ice in the veins — the engine's own pick!", "Textbook precision, right there!"],
      excellent: ["So close to perfection!", "A hair's breadth from the very best!"],
      good: ["Steady hands, steady nerves.", "Keeping the ship right on course."],
      inaccuracy: ["Oof, a small stumble there.", "The tension creeps in..."],
      mistake: ["Oh no — the position slips!", "A costly step in the wrong direction!"],
      blunder: ["DISASTER! What a turn of events!", "The wheels have come off, just like that!"],
    },
    deadpan: {
      best: ["Yes. That one.", "Correct, apparently."],
      excellent: ["Acceptable.", "Nearly flawless, for what that's worth."],
      good: ["Sure. Why not.", "A move was made."],
      inaccuracy: ["Eh.", "Could be worse."],
      mistake: ["That happened.", "Not great. Not terrible."],
      blunder: ["Well.", "That's one way to lose material."],
    },
    annotator: {
      best: ["The engine's top choice — principled and precise.", "Correct, and clearly so."],
      excellent: ["A fine, near-optimal try.", "Only a whisker off the very best."],
      good: ["A reasonable, solid continuation.", "Keeps the position in balance."],
      inaccuracy: ["?! Slightly imprecise.", "?! A small concession."],
      mistake: ["? A real error creeps in here.", "? This hands back the advantage."],
      blunder: ["?? A serious blunder.", "?? This should be close to losing now."],
    },
  };
  let commentaryLine = null;
  function commentate(cls, playedSan) {
    const bank = FLAVOR[settings.commentaryStyle] || FLAVOR.classic;
    const lines = bank[cls];
    if (!lines || !lines.length) return;
    const text = lines[Math.floor(Math.random() * lines.length)];
    commentaryLine = { cls, text, playedSan, t: Date.now() };
    if (settings.speakBlunders) {
      try {
        if ('speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(`${playedSan || ''}. ${text}`);
          u.rate = 1.05;
          u.volume = 0.9;
          speechSynthesis.cancel();
          speechSynthesis.speak(u);
        }
      } catch (_) {}
    }
    setTimeout(render, 10);
  }

  // ---------------------------------------------------------------- sounds
  let actx = null;
  // Blunder Guard's banner already gets your attention visually; this reads it out loud too, for
  // when you're not looking at the tab. Off by default -- it's a bigger interruption than a beep,
  // so it's opt-in rather than bundled into the existing sounds toggle.
  function speakBlunder(a) {
    if (!settings.speakBlunders || !a) return;
    try {
      if (!('speechSynthesis' in window)) return;
      const u = new SpeechSynthesisUtterance(`Blunder. ${a.playedSan} loses about ${a.lossPct} percent. ${a.bestSan} was better.`);
      u.rate = 1.05;
      u.volume = 0.9;
      speechSynthesis.cancel(); // don't stack utterances if several blunders land in quick succession
      speechSynthesis.speak(u);
    } catch (_) {}
  }
  function chime(kind) {
    if (!settings.sounds) return;
    if (settings.fxSound !== false && globalThis.SFA_SFX) { globalThis.SFA_SFX.play(kind); return; }
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const notes = { brilliant: [784, 988, 1175, 1568], great: [659, 988], done: [523, 659, 784], solve: [880, 1319] }[kind] || [880];
      const t0 = actx.currentTime + 0.01;
      notes.forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        const t = t0 + i * 0.085;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.55);
        o.connect(g).connect(actx.destination);
        o.start(t);
        o.stop(t + 0.6);
      });
    } catch (_) {}
  }
  let chimeKey = '';
  let flowKey = '';

  // ---------------------------------------------------------------- win celebration
  // Plays a bundled video full-screen the moment YOUR side delivers checkmate. Guarded so it
  // fires once per finished game, and fails silently if the asset isn't there (a personal build
  // can drop their own clip in at assets/win.mp4 — it's not part of the public download).
  let winFiredKey = '';
  function myColorGuess() {
    if (settings.side === 'w' || settings.side === 'b') return settings.side;
    return flipped ? 'b' : 'w';
  }
  function playWinVideo() {
    if (document.getElementById('sfa-win-overlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'sfa-win-overlay';
    const vid = document.createElement('video');
    vid.src = chrome.runtime.getURL('assets/win.mp4');
    vid.autoplay = true;
    vid.controls = false;
    vid.playsInline = true;
    const close = document.createElement('button');
    close.className = 'sfa-win-close';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Close');
    const dismiss = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') dismiss(); };
    close.addEventListener('click', dismiss);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) dismiss(); });
    document.addEventListener('keydown', onKey);
    vid.addEventListener('ended', dismiss);
    vid.addEventListener('error', dismiss); // asset missing on this build — fail quietly, no broken-video box
    overlay.appendChild(vid);
    overlay.appendChild(close);
    document.body.appendChild(overlay);
  }
  function maybeCelebrateWin(fen) {
    if (settings.winVideo === false) return;
    if (winFiredKey === fen) return;
    let g;
    try { g = new Chess(fen); } catch (_) { return; }
    if (!g.isCheckmate()) return;
    const winner = g.turn() === 'w' ? 'b' : 'w'; // the side to move is the one just mated
    if (winner !== myColorGuess()) return;
    winFiredKey = fen;
    playWinVideo();
  }

  // ---------------------------------------------------------------- stream overlay (OBS)
  // Writes the current eval/best-move/accuracy state to local storage, throttled, for the
  // overlay.html page to pick up live (via chrome.storage.onChanged) and render as a transparent,
  // window-capture-friendly broadcast graphic. Cheap to always keep current — only overlay.html
  // ever reads it, so there's no cost when nobody has that page open.
  let lastBroadcast = 0;
  function broadcastLive(best) {
    const now = Date.now();
    if (now - lastBroadcast < 400) return;
    lastBroadcast = now;
    if (!pos || !settings.enabled || !best || !best.pv || !best.pv[0]) { chrome.storage.local.set({ sfaLiveBroadcast: null }); return; }
    const sc = whiteScore(best, pos.stm);
    let bestSan = '';
    try { bestSan = uciToSan(pos.fen, best.pv[0]); } catch (_) {}
    chrome.storage.local.set({ sfaLiveBroadcast: {
      t: now, fen: pos.fen, stm: pos.stm, cp: sc.cp, mate: sc.mate, depth: best.depth,
      bestSan, engineName, opening: openingName || '', site: SITE,
    } });
  }

  // ---------------------------------------------------------------- hint levels
  let revealed = false; // in "hint first" mode the move only shows after you ask for it
  const hintHidden = () => settings.hintMode === 'hint' && !revealed;
  function reveal() { revealed = true; render(); }

  // ---------------------------------------------------------------- rating-matched hint
  // Instead of always drawing the engine's true best move, pick among the top candidate lines the
  // way a player near a chosen rating plausibly would: add rating-scaled random noise to each
  // line's eval and take whichever one comes out on top. Lower rating = more noise = a stronger
  // chance of landing on a merely-good move instead of THE move. Cached per-position so the arrow
  // doesn't jitter between renders of the same position.
  let ratedCache = { fen: '', elo: 0, uci: null };
  function gaussianNoise() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function ratedNoiseCp(elo) {
    const t = Math.max(0, Math.min(1, (elo - 400) / (2800 - 400)));
    return 230 * Math.pow(1 - t, 1.6); // ~230cp of noise at 400, tapering to ~0 near 2800
  }
  function lineCp(l) {
    if (!l) return null;
    if (l.mate != null) return l.mate > 0 ? 100000 - l.mate : -100000 - l.mate;
    return l.cp || 0;
  }
  function ratedMoveFor(fen) {
    const elo = settings.hintElo || 1200;
    if (ratedCache.fen === fen && ratedCache.elo === elo) return ratedCache.uci;
    const noise = ratedNoiseCp(elo);
    let bestUci = null, bestScore = -Infinity;
    for (let k = 1; k <= 5; k++) {
      const l = lines[k];
      if (!l || !l.pv || !l.pv[0]) continue;
      const score = lineCp(l) + gaussianNoise() * noise;
      if (score > bestScore) { bestScore = score; bestUci = l.pv[0]; }
    }
    const uci = bestUci || (lines[1] && lines[1].pv[0]) || null;
    ratedCache = { fen, elo, uci };
    return uci;
  }

  // ---------------------------------------------------------------- line player
  // Steps through the engine's best line on the board: arrows for each move, ghosts of the moved
  // pieces where they land, and the pieces that left their squares faded out.
  const lp = { fen: '', pv: [], k: 0, timer: 0, manual: false, opening: null };
  function lpReset() { clearInterval(lp.timer); lp.timer = 0; lp.k = 0; lp.fen = ''; lp.pv = []; lp.manual = false; lp.opening = null; dimSquares = []; }
  function lpStep(to) {
    if (!pos) return;
    if (!lp.manual && (!lp.k || lp.fen !== pos.fen)) {
      const l = lines[1];
      if (!l || !l.pv || !l.pv.length) return;
      lp.fen = pos.fen;
      lp.pv = l.pv.slice(0, 16);
    }
    lp.k = Math.max(0, Math.min(lp.pv.length, to));
    if (!lp.k && !lp.manual) lpReset();
    render();
  }
  function lpToggle() {
    if (lp.timer) { clearInterval(lp.timer); lp.timer = 0; renderDock(); return; }
    if (!lp.k || lp.k >= lp.pv.length) lpStep(1); else lpStep(lp.k + 1);
    lp.timer = setInterval(() => {
      if (!lp.pv.length || lp.k >= lp.pv.length) { clearInterval(lp.timer); lp.timer = 0; renderDock(); return; }
      lpStep(lp.k + 1);
    }, 1000);
    renderDock();
  }
  // "Play This Opening" (Openings tab): same ghost/arrow walkthrough as the engine line player,
  // seeded from the opening's own move list (replayed from the start position) instead of a PV,
  // and anchored to whatever's actually on the board right now — it only animates as far as the
  // opening's moves are still legal from there (same graceful stop the engine line player already has).
  function lpStartOpening(op) {
    if (!pos) return;
    const g = new Chess();
    const uci = [];
    for (const san of op.moves) {
      let m;
      try { m = g.move(san, { strict: false }); } catch (_) { m = null; }
      if (!m) break;
      uci.push(m.from + m.to + (m.promotion || ''));
    }
    if (!uci.length) return;
    clearInterval(lp.timer);
    lp.manual = true;
    lp.opening = op;
    lp.fen = pos.fen;
    lp.pv = uci;
    lp.k = 0;
    lpStep(1);
    lp.timer = setInterval(() => {
      if (!lp.pv.length || lp.k >= lp.pv.length) { clearInterval(lp.timer); lp.timer = 0; renderDock(); return; }
      lpStep(lp.k + 1);
    }, 900);
    renderDock();
  }
  function lpRender() {
    let g;
    try { g = new Chess(lp.fen); } catch (_) { return; }
    const start = g.board();
    const list = [];
    const stm = stmOf(lp.fen);
    for (let i = 0; i < lp.k; i++) {
      let m;
      try { m = g.move({ from: lp.pv[i].slice(0, 2), to: lp.pv[i].slice(2, 4), promotion: lp.pv[i][4] }); } catch (_) { m = null; }
      if (!m) break;
      const last = i === lp.k - 1;
      list.push({ uci: lp.pv[i], color: m.color === stm ? bestColorFor(null) : '#e8a33d', opacity: last ? 0.95 : 0.5, width: last ? 15 : 11, best: last, rank: i + 1, line: true });
    }
    setArrows(list);
    // ghosts where the board differs from the real position
    const now = g.board();
    const ghosts = [];
    dimSquares = [];
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const a = start[r][f], b = now[r][f];
      const same = a && b && a.type === b.type && a.color === b.color;
      if (same) continue;
      const sq = FILES[f] + (8 - r);
      if (a) dimSquares.push(sq);
      if (b) ghosts.push({ sq, img: pieceImageFor(b.color, b.type) });
    }
    if (ensureFxLayer())
      fxLayer.innerHTML = ghosts.map((x) => { const p = squareBox(x.sq); return `<i class="sfa-lp-ghost" style="left:${p.left}%;top:${p.top}%;background-image:${x.img.replace(/"/g, "'")}"></i>`; }).join('');
    syncDim();
  }

  // ---------------------------------------------------------------- hover preview
  // Hover over one of your pieces: every square it can go to gets a dot rated by Stockfish.
  const hov = { sq: null, timer: 0, cache: new Map(), down: false };
  function hoverClear() {
    clearTimeout(hov.timer);
    if (hov.sq) { hov.sq = null; if (!lp.k) fxLayer.innerHTML = ''; }
  }
  document.addEventListener('pointerdown', () => { hov.down = true; hoverClear(); }, true);
  document.addEventListener('pointerup', () => { hov.down = false; }, true);
  document.addEventListener('pointermove', (e) => {
    if (!settings.hover || !settings.enabled || !pos || hov.down || lp.k || hintHidden() || (review && review.running)) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (sq === hov.sq) return;
    let ok = false;
    if (sq) { try { const p = new Chess(pos.fen).get(sq); ok = !!(p && p.color === pos.stm); } catch (_) {} }
    if (!ok) { hoverClear(); return; }
    hoverClear();
    hov.sq = sq;
    const fen = pos.fen;
    hov.timer = setTimeout(() => hoverRun(fen, sq), 160);
  }, { passive: true });
  // ---- instant "danger radar": before the engine even weighs in, flag destination squares that
  // would leave the moving piece hanging for free (or in a trade it loses on). Pure geometry via
  // chess.js's own attackers/isAttacked, so it's ready the instant you pick up a piece.
  const DANGER_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  function dangerSquares(fen, sq) {
    const danger = new Set();
    let base;
    try { base = new Chess(fen); } catch (_) { return danger; }
    const piece = base.get(sq);
    if (!piece) return danger;
    let moves = [];
    try { moves = base.moves({ square: sq, verbose: true }); } catch (_) {}
    for (const m of moves) {
      let g2, mv;
      try { g2 = new Chess(fen); mv = g2.move({ from: m.from, to: m.to, promotion: m.promotion }); } catch (_) { continue; }
      if (!mv) continue;
      const opp = mv.color === 'w' ? 'b' : 'w';
      const to = m.to;
      if (!g2.isAttacked(to, opp)) continue;
      const defended = g2.isAttacked(to, mv.color);
      const movedVal = DANGER_VAL[piece.type] || 0;
      let cheapestAttacker = Infinity;
      for (const a of g2.attackers(to, opp)) { const ap = g2.get(a); if (ap) cheapestAttacker = Math.min(cheapestAttacker, DANGER_VAL[ap.type] ?? 0); }
      if (!defended || cheapestAttacker < movedVal) danger.add(to);
    }
    return danger;
  }
  async function hoverRun(fen, sq) {
    const key = fen + sq;
    let res = hov.cache.get(key);
    if (!res) {
      let moves = [];
      try { moves = new Chess(fen).moves({ square: sq, verbose: true }); } catch (_) {}
      if (!moves.length) return;
      const ucis = [...new Set(moves.map((m) => m.from + m.to + (m.promotion ? 'q' : '')))];
      const danger = dangerSquares(fen, sq);
      hoverDraw(fen, sq, null, ucis, danger);
      const r = await runJob({ fen, depth: 10, multipv: ucis.length, searchmoves: ucis, timeout: 8000 });
      res = Object.values(r.lines).filter((l) => l.pv && l.pv[0]);
      if (res.length) hov.cache.set(key, res);
      if (hov.cache.size > 64) hov.cache.delete(hov.cache.keys().next().value);
    }
    if (hov.sq === sq && pos && pos.fen === fen) hoverDraw(fen, sq, res);
  }
  function hoverDraw(fen, sq, res, pendingUcis, danger) {
    if (!ensureFxLayer()) return;
    let html = '';
    const stmW = stmOf(fen) === 'w' ? 1 : -1;
    let g = null;
    try { g = new Chess(fen); } catch (_) {}
    if (!res) {
      for (const u of pendingUcis) {
        const to = u.slice(2, 4), b = squareBox(to), isDanger = danger && danger.has(to);
        html += `<i class="sfa-hv sfa-hv-wait${isDanger ? ' sfa-hv-danger' : ''}" style="left:${b.left}%;top:${b.top}%"><b></b>${isDanger ? '<em>⚠ hangs</em>' : ''}</i>`;
      }
    } else {
      const top = Math.max(...res.map(stmWin), stmWin(lines[1]));
      const sorted = [...res].sort((a, b) => stmWin(b) - stmWin(a));
      for (const l of sorted) {
        const to = l.pv[0].slice(2, 4), b = squareBox(to);
        const loss = top - stmWin(l);
        const cls = l === sorted[0] && loss < 1 ? 'best' : loss < 2 ? 'excellent' : loss < 5 ? 'good' : loss < 10 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
        const sc = { cp: l.cp === null || l.cp === undefined ? null : l.cp * stmW, mate: l.mate === null || l.mate === undefined ? null : l.mate * stmW };
        const cap = g && g.get(to);
        html += `<i class="sfa-hv${cap ? ' sfa-hv-cap' : ''}" style="left:${b.left}%;top:${b.top}%;--hv:${RC[cls]}"><b></b><em>${esc(scoreText(sc))}</em>${cls === 'best' ? `<s>${RICON.best}</s>` : ''}</i>`;
      }
    }
    fxLayer.innerHTML = html;
  }

  // ---------------------------------------------------------------- opening trainer
  function bookMoves(fen) {
    const out = [];
    try {
      const g = new Chess(fen);
      for (const m of g.moves({ verbose: true })) {
        g.move(m);
        const hit = OPENINGS[bookKey(g.fen())];
        g.undo();
        if (hit) out.push({ san: m.san, name: hit[1] });
      }
    } catch (_) {}
    return out;
  }
  // the region banner: still-on-line SAN sequence check against the picked country/state opening
  function regionHtml() {
    if (!regionOpening) return '';
    const gd = gameData();
    const ply = gd.moves.length;
    for (let i = 0; i < ply; i++) if (!gd.moves[i] || gd.moves[i].san !== regionOpening.moves[i]) return '';
    if (ply >= regionOpening.moves.length) return '';
    const next = regionOpening.moves[ply];
    let label;
    if (regionOpening.kind === 'opening') label = `📖 Training: ${esc(regionOpening.name)} (${esc(regionOpening.eco)})`;
    else if (regionOpening.kind === 'country') label = `🌍 Training: ${esc(regionOpening.name)} — ${esc(regionOpening.region)}`;
    else label = `🌍 Training: ${esc(regionOpening.name)} — ${esc(regionOpening.region)} (fun pick, not historical)`;
    return `<div class="sfa-tr sfa-tr-region"><span class="sfa-tr-k">${label}</span>` +
      `<span class="sfa-tr-mv sfa-tr-mv-pick" title="Next move in this line">${esc(next)}</span></div>`;
  }
  let trainerCache = { fen: '', html: '' };
  function trainerHtml() {
    if (!pos) return '';
    const rh = regionHtml();
    if (!settings.trainer) return rh;
    if (trainerCache.fen === pos.fen + (pos.hist ? pos.hist.length : '')) return rh + trainerCache.html;
    let html = '';
    const full = +(pos.fen.split(' ')[5] || 1);
    const here = bookMoves(pos.fen);
    if (here.length && full <= 25) {
      html = `<div class="sfa-tr"><span class="sfa-tr-k">Book moves</span>${here.slice(0, 6).map((b) => `<span class="sfa-tr-mv" title="${esc(b.name)}">${esc(b.san)}</span>`).join('')}</div>`;
    } else if (pos.hist && pos.hist.length > 1 && full <= 25) {
      let j = -1;
      for (let i = pos.hist.length - 1; i >= 0; i--) if (OPENINGS[bookKey(pos.hist[i])] || i === 0) { j = i; break; }
      if (j >= 0 && j < pos.hist.length - 1) {
        const gd = gameData();
        const mv = gd.moves[j];
        const alts = bookMoves(pos.hist[j]).filter((b) => !mv || b.san !== mv.san);
        if (mv) {
          const n = Math.floor(j / 2) + 1, dots = j % 2 ? '...' : '.';
          html = `<div class="sfa-tr sfa-tr-out"><span class="sfa-tr-k">Out of book after ${n}${dots} ${esc(mv.san)}</span>` +
            (alts.length ? `<span class="sfa-tr-sub">Theory here:</span>${alts.slice(0, 4).map((b) => `<span class="sfa-tr-mv" title="${esc(b.name)}">${esc(b.san)}</span>`).join('')}` : '') + `</div>`;
        }
      }
    }
    trainerCache = { fen: pos.fen + (pos.hist ? pos.hist.length : ''), html };
    return rh + html;
  }

  // ---------------------------------------------------------------- opening explorer
  // Win/draw/loss stats for the current position, straight from Lichess's public database —
  // the same one chess.com and lichess.org show on their own explorer tabs.
  let explorerDb = 'masters', explorerPreview = null, expLastFen = '';
  const expCache = new Map();
  const empty = (t) => `<div class="sfa-exp-empty">${esc(t)}</div>`;
  chrome.storage.local.get({ sfaExplorerDb: 'masters' }, (l) => {
    explorerDb = l.sfaExplorerDb === 'lichess' ? 'lichess' : 'masters';
    for (const b of dock.querySelectorAll('.sfa-exp-db button')) b.classList.toggle('sfa-on', b.dataset.db === explorerDb);
  });
  function expKey(fen, db) { return db + '|' + fen.split(' ').slice(0, 4).join(' '); }
  function renderExplorer(force) {
    if (!pos) return;
    const body = $d('.sfa-exp-body');
    const key = expKey(pos.fen, explorerDb);
    if (!force && key === expLastFen && body.innerHTML) return;
    expLastFen = key;
    const cached = expCache.get(key);
    if (cached === undefined) {
      body.innerHTML = skeleton(5);
      expCache.set(key, null);
      chrome.runtime.sendMessage({ type: 'explorer', fen: pos.fen, db: explorerDb }).then((r) => {
        expCache.set(key, r && r.ok ? r.data : false);
        if (view === 'explorer' && expKey(pos.fen, explorerDb) === key) renderExplorer(true);
      }).catch(() => { expCache.set(key, false); if (view === 'explorer') renderExplorer(true); });
      return;
    }
    if (cached === null) { body.innerHTML = skeleton(5); return; }
    if (cached === false) { body.innerHTML = empty('Couldn’t reach the opening database. Try again in a moment.'); return; }
    const total = (cached.white || 0) + (cached.draws || 0) + (cached.black || 0);
    if (!cached.moves || !cached.moves.length || !total) { body.innerHTML = empty(explorerDb === 'masters' ? 'No master games have reached this exact position.' : 'No games in the database for this exact position.'); return; }
    const rows = cached.moves.slice(0, 12).map((m) => {
      const n = (m.white || 0) + (m.draws || 0) + (m.black || 0);
      const wp = n ? (m.white / n) * 100 : 0, dp = n ? (m.draws / n) * 100 : 0, bp = n ? (m.black / n) * 100 : 0;
      const uci = m.uci || (m.san ? sanToUci(m.san) : '');
      return `<div class="sfa-exp-row${explorerPreview === uci ? ' sfa-exp-on' : ''}" data-uci="${esc(uci)}">` +
        `<span class="sfa-exp-san">${esc(m.san)}</span>` +
        `<div class="sfa-exp-bar"><i style="width:${wp.toFixed(1)}%;background:#e9e9e6"></i><i style="width:${dp.toFixed(1)}%;background:#8b8987"></i><i style="width:${bp.toFixed(1)}%;background:#514f4c"></i></div>` +
        `<span class="sfa-exp-pct">${wp.toFixed(0)}/${dp.toFixed(0)}/${bp.toFixed(0)}</span>` +
        `<span class="sfa-exp-n">${n.toLocaleString()}</span></div>`;
    }).join('');
    const top = (cached.topGames || []).slice(0, 3).map((g) => {
      const w = g.white && g.white.name, b = g.black && g.black.name;
      return w && b ? `<div class="sfa-exp-game">${esc(w)} (${g.white.rating || '?'}) – ${esc(b)} (${g.black.rating || '?'}) ${esc(g.winner === 'white' ? '1–0' : g.winner === 'black' ? '0–1' : '½–½')}${g.year ? `, ${g.year}` : ''}</div>` : '';
    }).join('');
    body.innerHTML = `<div class="sfa-exp-h"><span>Move</span><span>Games</span><span>W/D/B</span><span></span></div>${rows}` +
      (top ? `<div class="sfa-exp-games">${top}</div>` : '');
  }
  // the explorer only gives SAN for some rows; turn it into a uci move using the live position
  function sanToUci(san) {
    try { const g = new Chess(pos.fen); const m = g.move(san); return m ? m.from + m.to + (m.promotion || '') : ''; } catch (_) { return ''; }
  }

  // ---------------------------------------------------------------- divergence finder
  // After a loss, finds the last position your game was still in known theory, then asks the
  // Lichess masters database what strong players actually play there -- a sharper version of the
  // "out of book" note that points at a real, played continuation instead of just a list of
  // locally-known book moves.
  function rvLost(rv) { return (rv.result === '1-0' && rv.side === 'b') || (rv.result === '0-1' && rv.side === 'w'); }
  function findDivergencePly(rv) {
    let last = -1;
    for (let i = 0; i < rv.moves.length; i++) {
      const full = +rv.fens[i].split(' ')[5];
      if (full > 30 || !OPENINGS[bookKey(rv.fens[i + 1])]) break;
      last = i;
    }
    return last;
  }
  function triggerDivergence(rv) {
    const last = findDivergencePly(rv);
    if (last < 0 || last + 1 >= rv.moves.length) { rv.divergence = null; renderReview(); return; }
    const fen = rv.fens[last + 1];
    chrome.runtime.sendMessage({ type: 'explorer', fen, db: 'masters' }, (r) => {
      if (chrome.runtime.lastError || !r || !r.ok || !r.data || !r.data.moves || !r.data.moves.length) { rv.divergence = null; renderReview(); return; }
      const top = r.data.moves[0];
      const posTotal = (r.data.white || 0) + (r.data.draws || 0) + (r.data.black || 0);
      const topTotal = (top.white || 0) + (top.draws || 0) + (top.black || 0);
      if (!posTotal) { rv.divergence = null; renderReview(); return; }
      rv.divergence = { ply: last + 1, playedSan: rv.moves[last + 1].san, topSan: top.san, pct: (topTotal / posTotal) * 100, games: posTotal };
      renderReview();
    });
  }

  // ---------------------------------------------------------------- natural (human) move
  // A second, cyan arrow for the move a human is most likely to actually play — not necessarily
  // the computer-perfect one. When the position is in Lichess's database we use real human move
  // popularity (the most-played move wins, straight from the numbers); off the database we fall back
  // to a quick heuristic over the engine's own candidate lines: captures, checks and central moves
  // read as "natural" to a human eye, penalised if they give up much more than a point of advantage.
  const natCache = new Map(); // fen -> explorer moves array | false (no data) | null (loading)
  function fetchNatural(fen) {
    if (natCache.has(fen)) return;
    natCache.set(fen, null);
    try {
      chrome.runtime.sendMessage({ type: 'explorer', fen, db: 'lichess' }, (r) => {
        if (chrome.runtime.lastError) { natCache.set(fen, false); return; }
        natCache.set(fen, r && r.ok && r.data && r.data.moves && r.data.moves.length ? r.data.moves : false);
        if (pos && pos.fen === fen) render();
      });
    } catch (_) { natCache.set(fen, false); }
  }
  // Style weights are a transparent, hand-tuned heuristic over the engine's own candidate lines —
  // a stylistic leaning, not a model of any specific player's actual games. "popular" never reaches
  // here with a weight set of its own; it's the Explorer-backed path in naturalMoveFor, and only
  // falls back to the 'popular' weights below when there's no database data for the position.
  const STYLE_WEIGHTS = {
    popular:     { top: 1.5, capture: 3,   check: 2,   central: 2,   lossClose: 2, lossMid: 1,  lossFar: -1, lossCloseCp: 50,  lossMidCp: 120 },
    positional:  { top: 2,   capture: 0.5, check: 0.5, central: 3.5, lossClose: 3, lossMid: 0,  lossFar: -3, lossCloseCp: 30,  lossMidCp: 80 },
    aggressive:  { top: 0.5, capture: 3.5, check: 4,   central: 1,   lossClose: 2, lossMid: 1.5, lossFar: 0.5, lossCloseCp: 80,  lossMidCp: 220 },
    sharp:       { top: 1,   capture: 4.5, check: 5,   central: 0.5, lossClose: 2, lossMid: 2,  lossFar: 1,  lossCloseCp: 100, lossMidCp: 300 },
  };
  function heuristicNatural(fen, style) {
    const w = STYLE_WEIGHTS[style] || STYLE_WEIGHTS.popular;
    const bl = lines[1];
    const bestCp = bl ? (bl.mate != null ? (bl.mate > 0 ? 10000 : -10000) : bl.cp) : null;
    const max = Math.max(2, settings.multipv || 1, style && style !== 'popular' ? 4 : 0);
    let top = null, topScore = -Infinity;
    for (let k = 1; k <= max; k++) {
      const l = lines[k];
      if (!l || !l.pv[0]) continue;
      const uci = l.pv[0];
      let score = k === 1 ? w.top : 0;
      try {
        const g = new Chess(fen);
        const mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
        if (mv) {
          if (mv.captured) score += w.capture;
          if (g.isCheck()) score += w.check;
          const toFile = uci.charCodeAt(2) - 97, toRank = +uci[3] - 1;
          score += w.central * Math.max(0, 1 - Math.max(Math.abs(toFile - 3.5), Math.abs(toRank - 3.5)) / 3.5);
        }
      } catch (_) { /* skip scoring this candidate */ }
      const cp = l.mate != null ? (l.mate > 0 ? 10000 : -10000) : l.cp;
      if (bestCp != null && cp != null) {
        const loss = bestCp - cp;
        score += loss <= w.lossCloseCp ? w.lossClose : loss <= w.lossMidCp ? w.lossMid : w.lossFar;
      }
      if (score > topScore) { topScore = score; top = uci; }
    }
    return top;
  }
  function naturalMoveFor(fen) {
    const style = settings.naturalStyle || 'popular';
    if (style !== 'popular') return heuristicNatural(fen, style);
    fetchNatural(fen);
    const cached = natCache.get(fen);
    if (cached) {
      const sorted = cached.slice().sort((a, b) => ((b.white || 0) + (b.draws || 0) + (b.black || 0)) - ((a.white || 0) + (a.draws || 0) + (a.black || 0)));
      const uci = sorted[0].uci || (sorted[0].san ? sanToUci(sorted[0].san) : '');
      if (uci) return uci;
    }
    return heuristicNatural(fen, 'popular');
  }

  let review = null;
  let view = 'analysis';
  async function startReview() {
    const { fens, moves } = gameData();
    if (!moves.length) { review = { error: 'No moves found. Open a game with a move list (a live game, the analysis board, or a finished game) and try again.' }; renderReview(); return; }
    const myReview = (review = { key: moves.map((m) => m.uci).join(' '), fens, moves, evals: [], results: [], running: true, progress: 0, sel: -1, side: flipped ? 'b' : 'w' });
    renderReview();
    for (let i = 0; i < fens.length; i++) {
      if (review !== myReview) return; // cancelled
      let ev;
      let g = null;
      try { g = new Chess(fens[i]); } catch (_) {}
      if (g && g.isGameOver()) ev = { over: true, mated: g.isCheckmate() };
      else {
        const r = await runJob({ fen: fens[i], depth: settings.reviewDepth || 12, multipv: 2, timeout: 30000 });
        ev = { lines: r.lines, best: (r.lines[1] && r.lines[1].pv[0]) || r.best };
      }
      myReview.evals[i] = ev;
      myReview.progress = (i + 1) / fens.length;
      renderReview();
    }
    computeReview(myReview);
    myReview.running = false;
    myReview.gk = myReview.key.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
    savePuzzles(myReview);
    saveGame(myReview);
    chime('done');
    renderReview();
  }
  // winning chances for White after position i
  function whiteWinAt(rv, i) {
    const ev = rv.evals[i];
    if (!ev) return 50;
    const w = stmOf(rv.fens[i]) === 'w';
    if (ev.over) return ev.mated ? (w ? 0 : 100) : 50;
    const p = stmWin(ev.lines[1]);
    return w ? p : 100 - p;
  }
  function computeReview(rv) {
    const res = [];
    for (let i = 0; i < rv.moves.length; i++) {
      const mv = rv.moves[i], before = rv.evals[i];
      const wb = whiteWinAt(rv, i), wa = whiteWinAt(rv, i + 1);
      const s = mv.color === 'w' ? 1 : -1;
      const pb = mv.color === 'w' ? wb : 100 - wb, pa = mv.color === 'w' ? wa : 100 - wa;
      const loss = Math.max(0, pb - pa);
      const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
      const best = before && before.lines && before.lines[1] && before.lines[1].pv[0];
      const full = +rv.fens[i].split(' ')[5];
      let cls;
      if (OPENINGS[bookKey(rv.fens[i + 1])] && full <= 16) cls = 'book';
      else if (best && (mv.uci === best || mv.uci.slice(0, 4) === best.slice(0, 4))) {
        cls = 'best';
        try { const e = Explain.explain(rv.fens[i], before.lines, { openings: OPENINGS }); if (e && (e.cls === 'brilliant' || e.cls === 'great')) cls = e.cls; } catch (_) {}
      } else if (loss < 2) cls = 'excellent';
      else if (loss < 5) cls = 'good';
      else {
        cls = loss < 10 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
        const prev = res[i - 1];
        if (prev && (prev.cls === 'mistake' || prev.cls === 'blunder') && loss >= 10 && pa >= 35) cls = 'miss';
      }
      void s;
      let tags = [];
      if ((cls === 'mistake' || cls === 'blunder' || cls === 'miss') && best && Tactics) {
        try { tags = Tactics.detect(rv.fens[i], best); } catch (_) { tags = []; }
      }
      res.push({ cls, loss, acc, best, bestSan: best ? uciToSan(rv.fens[i], best) : '', wa, tags });
    }
    rv.results = res;
    const accOf = (c) => {
      const a = res.filter((r, i) => rv.moves[i].color === c).map((r) => Math.max(r.acc, 1));
      if (!a.length) return null;
      const mean = a.reduce((x, y) => x + y, 0) / a.length;
      const harm = a.length / a.reduce((x, y) => x + 1 / y, 0);
      return (mean + harm) / 2;
    };
    rv.acc = { w: accOf('w'), b: accOf('b') };
    rv.counts = { w: {}, b: {} };
    res.forEach((r, i) => { const c = rv.moves[i].color; rv.counts[c][r.cls] = (rv.counts[c][r.cls] || 0) + 1; });
    // key moments: the biggest swings, plus brilliant moves
    const km = res.map((r, i) => ({ i, w: r.cls === 'brilliant' ? 40 : r.cls === 'great' ? 12 : r.loss }))
      .filter((x) => x.w >= 8).sort((a, b) => b.w - a.w).slice(0, 5).map((x) => x.i).sort((a, b) => a - b);
    rv.keyMoments = km;
    try {
      const last = rv.fens[rv.fens.length - 1];
      const g = new Chess(last);
      rv.result = g.isCheckmate() ? (stmOf(last) === 'w' ? '0-1' : '1-0') : g.isGameOver() ? '1/2-1/2' : '*';
    } catch (_) { rv.result = '*'; }
  }
  // a summary of every reviewed game, for the Stats page
  function saveGame(rv) {
    if (!rv.results || !rv.acc) return;
    const last = rv.fens[rv.fens.length - 1];
    let result = '*';
    try { const g = new Chess(last); if (g.isCheckmate()) result = stmOf(last) === 'w' ? '0-1' : '1-0'; else if (g.isGameOver()) result = '1/2-1/2'; } catch (_) {}
    let opening = '';
    for (let i = Math.min(rv.fens.length - 1, 30); i >= 0; i--) { const o = OPENINGS[bookKey(rv.fens[i])]; if (o) { opening = o[1]; break; } }
    let opponent = null;
    try { const names = readPlayerNames(); if (names) opponent = names[rv.side === 'w' ? 'b' : 'w'] || null; } catch (_) {}
    // time-pressure correlation: timeLog only has entries for moves made since tracking started,
    // and both it and rv.results end at the same (current, final) move -- so align from the end.
    let timeEntries = null;
    const offset = rv.results.length - timeLog.length;
    if (timeLog.length && offset >= 0) {
      timeEntries = timeLog.map((t, i) => ({ cls: rv.results[offset + i].cls, spent: Math.round(t.spent * 10) / 10, left: Math.round(t.left) }))
        .filter((e, i) => rv.moves[offset + i].color === rv.side);
    }
    const g = { id: rv.gk, date: Date.now(), site: SITE, url: location.href, side: rv.side, acc: rv.acc, counts: rv.counts, opening, plies: rv.moves.length, result, opponent, timeEntries };
    chrome.storage.local.get({ sfaGames: [] }, (l) => {
      const list = [g, ...l.sfaGames.filter((x) => x.id !== g.id)].slice(0, 500);
      chrome.storage.local.set({ sfaGames: list });
    });
    bumpDailyActivity('reviews');
    saveMistakePatterns(rv);
    recordOutcome(rv.side, result);
  }
  // keeps the last 20 game outcomes (for whichever side you were playing) so a rough losing
  // streak can be noticed and surfaced as a gentle "maybe take a break" check-in — never nagging,
  // just a dismissible line on the review panel, and only for an actual losing streak, not a dip.
  let tiltStreak = 0, tiltDismissedAt = 0;
  function recordOutcome(side, result) {
    if ((side !== 'w' && side !== 'b') || result === '*') return;
    const outcome = result === '1/2-1/2' ? 'draw' : (result === '1-0') === (side === 'w') ? 'win' : 'loss';
    chrome.storage.local.get({ sfaRecentOutcomes: [] }, (l) => {
      const list = [...(l.sfaRecentOutcomes || []), { outcome, ts: Date.now() }].slice(-20);
      chrome.storage.local.set({ sfaRecentOutcomes: list });
      let streak = 0;
      for (let i = list.length - 1; i >= 0; i--) { if (list[i].outcome === 'loss') streak++; else break; }
      tiltStreak = streak;
      renderReview();
    });
  }
  // remembers which tactical motif you missed each time you blunder, mistake or miss a move, so the
  // Stats page can show your recurring blind spots and the panel can call one out when it recurs
  function saveMistakePatterns(rv) {
    const mine = rv.moves.map((m, i) => (m.color === rv.side ? i : -1)).filter((i) => i >= 0);
    const seen = {};
    for (const i of mine) {
      const r = rv.results[i];
      if (!r || !r.tags || !r.tags.length) continue;
      for (const t of r.tags) seen[t] = (seen[t] || 0) + 1;
    }
    if (!Object.keys(seen).length) return;
    chrome.storage.local.get({ sfaMistakePatterns: {} }, (l) => {
      const pat = l.sfaMistakePatterns || {};
      for (const t in seen) pat[t] = (pat[t] || 0) + seen[t];
      chrome.storage.local.set({ sfaMistakePatterns: pat });
    });
  }
  // one shared day-streak + activity log, kept across Puzzles, Review and the Stats page, so
  // reviewing a game keeps your streak alive exactly the same as solving a puzzle does
  function bumpDailyActivity(kind) {
    const dayStr = (d) => d.toISOString().slice(0, 10);
    const today = dayStr(new Date()), y = dayStr(new Date(Date.now() - 864e5));
    chrome.storage.local.get({ sfaStreak: { cur: 0, best: 0, day: 0, lastDay: '', total: 0 }, sfaActivity: {} }, (l) => {
      const streak = l.sfaStreak, act = l.sfaActivity || {};
      if (streak.lastDay !== today) { streak.day = streak.lastDay === y ? streak.day + 1 : 1; streak.lastDay = today; }
      act[today] = act[today] || {};
      act[today][kind] = (act[today][kind] || 0) + 1;
      // keep roughly a year of history so the heatmap never grows unbounded
      const cutoff = dayStr(new Date(Date.now() - 370 * 864e5));
      for (const k in act) if (k < cutoff) delete act[k];
      chrome.storage.local.set({ sfaStreak: streak, sfaActivity: act });
    });
  }
  // plain-English coach note for a reviewed move
  function coachNote(rv, i) {
    const r = rv.results[i], m = rv.moves[i], before = rv.evals[i], after = rv.evals[i + 1];
    const who = m.color === 'w' ? 'White' : 'Black', opp = m.color === 'w' ? 'Black' : 'White';
    const pct = (x) => Math.round(x) + '%';
    const myB = m.color === 'w' ? whiteWinAt(rv, i) : 100 - whiteWinAt(rv, i);
    const myA = m.color === 'w' ? whiteWinAt(rv, i + 1) : 100 - whiteWinAt(rv, i + 1);
    let bestTxt = '';
    try {
      if (before && before.lines && Explain) { const e = Explain.explain(rv.fens[i], before.lines, { openings: OPENINGS }); if (e) bestTxt = e.text; }
    } catch (_) {}
    const out = [];
    if (r.cls === 'book') out.push(`${m.san} is a known opening move.`);
    else if (['best', 'brilliant', 'great'].includes(r.cls)) out.push(bestTxt || `${m.san} is the engine's top choice.`);
    else if (r.cls === 'excellent' || r.cls === 'good') {
      out.push(`${m.san} keeps things about level with the best move${r.bestSan ? ` (${r.bestSan})` : ''}.`);
    } else {
      out.push(`${m.san} drops ${who}'s winning chances from ${pct(myB)} to ${pct(myA)}.`);
      const rep2 = after && after.lines && after.lines[1] && after.lines[1].pv && after.lines[1].pv[0];
      if (rep2) { const rs = uciToSan(rv.fens[i + 1], rep2); if (rs) out.push(`${opp} can answer with ${rs}.`); }
      if (r.bestSan) out.push(`Better was ${r.bestSan}.` + (bestTxt ? ' ' + bestTxt : ''));
    }
    return out.join(' ');
  }

  // ---------------------------------------------------------------- puzzles from your mistakes
  function savePuzzles(rv) {
    if (!rv.results) return;
    const add = [];
    rv.puzzleIds = {};
    rv.results.forEach((r, i) => {
      if (rv.moves[i].color !== rv.side || !['mistake', 'blunder', 'miss'].includes(r.cls) || !r.best) return;
      const l = rv.evals[i].lines[1];
      const pid = (rv.fens[i] + r.best).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
      rv.puzzleIds[i] = pid;
      add.push({ id: pid, gk: rv.gk, fen: rv.fens[i], pv: (l.pv || [r.best]).slice(0, 6), bestSan: r.bestSan, played: rv.moves[i].san, cls: r.cls, tags: r.tags || [], moveNo: Math.floor(i / 2) + 1, date: Date.now(), site: SITE, url: location.href, solved: 0, tries: 0 });
    });
    rv.puzzles = add.length;
    if (!add.length) return;
    chrome.storage.local.get({ sfaPuzzles: [] }, (l) => {
      const have = new Set(l.sfaPuzzles.map((p) => p.id));
      const list = [...add.filter((p) => !have.has(p.id)), ...l.sfaPuzzles].slice(0, 300);
      chrome.storage.local.set({ sfaPuzzles: list });
    });
  }

  // ---------------------------------------------------------------- share card
  // Draws a shareable PNG summary of a finished Game Review: accuracy, the move breakdown,
  // the biggest blunder, any brilliancies, and the top missed tactical motifs for this game.
  function shareCard(rv) {
    if (!rv || !rv.results || !rv.acc) return;
    const W = 1080, H = 1080;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    // background
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#15202b'); bg.addColorStop(1, '#0c1319');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';
    // title
    ctx.fillStyle = '#ffffff'; ctx.font = '700 44px Arial, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('Game Review', 64, 100);
    ctx.fillStyle = '#7fa6c9'; ctx.font = '600 24px Arial, sans-serif';
    const openingTxt = (() => {
      let o = '';
      for (let i = Math.min(rv.fens.length - 1, 30); i >= 0; i--) { const x = OPENINGS[bookKey(rv.fens[i])]; if (x) { o = x[1]; break; } }
      return o;
    })();
    ctx.fillText(openingTxt || 'Stockfish Arrow', 64, 136);
    // accuracy
    const accTxt = (a) => (a === null || a === undefined ? '–' : a.toFixed(1));
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8e8e8'; ctx.font = '600 26px Arial, sans-serif';
    ctx.fillText('White', W * 0.28, 220); ctx.fillText('Black', W * 0.72, 220);
    ctx.font = '800 96px Arial, sans-serif';
    ctx.fillStyle = '#81b64c'; ctx.fillText(accTxt(rv.acc.w), W * 0.28, 310);
    ctx.fillStyle = '#b0b0b0'; ctx.fillText(accTxt(rv.acc.b), W * 0.72, 310);
    ctx.font = '500 22px Arial, sans-serif'; ctx.fillStyle = '#8a97a3';
    ctx.fillText('ACCURACY', W * 0.28, 342); ctx.fillText('ACCURACY', W * 0.72, 342);
    // divider
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.moveTo(64, 380); ctx.lineTo(W - 64, 380); ctx.stroke();
    // move-quality breakdown
    ctx.textAlign = 'left';
    let y = 440;
    for (const c of RORDER) {
      const w = rv.counts.w[c] || 0, b = rv.counts.b[c] || 0;
      if (!w && !b) continue;
      ctx.fillStyle = RC[c]; ctx.font = '700 28px Arial, sans-serif';
      ctx.fillText(RL[c], 64, y);
      ctx.textAlign = 'right';
      ctx.fillText(String(w), W * 0.46, y);
      ctx.fillText(String(b), W - 64, y);
      ctx.textAlign = 'left';
      y += 44;
    }
    // biggest blunder / brilliancy callouts
    y += 20;
    const brilliant = rv.results.map((r, i) => ({ r, i })).filter((x) => x.r.cls === 'brilliant');
    const blunders = rv.results.map((r, i) => ({ r, i })).filter((x) => x.r.cls === 'blunder').sort((a, b) => b.r.loss - a.r.loss);
    if (brilliant.length) {
      ctx.fillStyle = '#26c2a3'; ctx.font = '700 26px Arial, sans-serif';
      const m = rv.moves[brilliant[0].i];
      ctx.fillText(`✨ Brilliant: ${Math.floor(brilliant[0].i / 2) + 1}${m.color === 'w' ? '.' : '...'} ${m.san}${brilliant.length > 1 ? ` (+${brilliant.length - 1} more)` : ''}`, 64, y);
      y += 44;
    }
    if (blunders.length) {
      ctx.fillStyle = '#fa412d'; ctx.font = '700 26px Arial, sans-serif';
      const m = rv.moves[blunders[0].i];
      ctx.fillText(`💥 Biggest blunder: ${Math.floor(blunders[0].i / 2) + 1}${m.color === 'w' ? '.' : '...'} ${m.san}`, 64, y);
      y += 44;
    }
    // top missed tactical motifs this game
    const motifCount = {};
    for (const r of rv.results) if (r.tags) for (const t of r.tags) motifCount[t] = (motifCount[t] || 0) + 1;
    const topMotifs = Object.entries(motifCount).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (topMotifs.length) {
      y += 10;
      ctx.fillStyle = '#8a97a3'; ctx.font = '600 22px Arial, sans-serif';
      ctx.fillText('MISSED THIS GAME', 64, y);
      y += 36;
      ctx.fillStyle = '#e8e8e8'; ctx.font = '600 24px Arial, sans-serif';
      for (const [t, n] of topMotifs) {
        const label = (Tactics && Tactics.LABEL && Tactics.LABEL[t]) || t;
        ctx.fillText(`${TAG_ICON_SHARE[t] || '•'} ${label} × ${n}`, 64, y);
        y += 36;
      }
    }
    // footer
    ctx.textAlign = 'center'; ctx.fillStyle = '#5a6672'; ctx.font = '500 20px Arial, sans-serif';
    ctx.fillText('Stockfish Arrow — stockfish-arrow.vercel.app', W / 2, H - 48);
    cv.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      const d = new Date();
      a.href = URL.createObjectURL(blob);
      a.download = `stockfish-arrow-review-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.png`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }, 'image/png');
  }
  const TAG_ICON_SHARE = { hangingPiece: '🎁', fork: '🔱', pin: '📌', skewer: '🗡️', discoveredCheck: '💥', discoveredAttack: '👁️' };

  // ---------------------------------------------------------------- PGN export
  function exportPgn() {
    const rv = review && review.results && review.results.length ? review : null;
    const gd = rv || gameData();
    if (!gd.moves || !gd.moves.length) return;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    let result = '*';
    try {
      const g = new Chess(gd.fens[gd.fens.length - 1]);
      if (g.isCheckmate()) result = stmOf(g.fen()) === 'w' ? '0-1' : '1-0';
      else if (g.isGameOver()) result = '1/2-1/2';
    } catch (_) {}
    const head = [
      ['Event', 'Stockfish Arrow analysis'], ['Site', location.href], ['Date', `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`],
      ['White', '?'], ['Black', '?'], ['Result', result], ['Annotator', engineName + ' (Stockfish Arrow)'],
    ];
    if (rv && rv.acc) head.push(['WhiteAccuracy', rv.acc.w ? rv.acc.w.toFixed(1) : '?'], ['BlackAccuracy', rv.acc.b ? rv.acc.b.toFixed(1) : '?']);
    let body = '';
    gd.moves.forEach((m, i) => {
      if (m.color === 'w') body += `${Math.floor(i / 2) + 1}. `;
      else if (i === 0 || (rv && body.endsWith('} '))) body += `${Math.floor(i / 2) + 1}... `;
      body += m.san + ' ';
      if (rv) {
        const r = rv.results[i], ev = rv.evals[i + 1];
        let evs = '';
        if (ev && ev.over) evs = ev.mated ? (m.color === 'w' ? '#1' : '#-1') : '0.00';
        else if (ev && ev.lines[1]) { const sc = whiteScore(ev.lines[1], stmOf(rv.fens[i + 1])); evs = sc.mate !== null ? '#' + sc.mate : ((sc.cp || 0) / 100).toFixed(2); }
        let txt = `${RL[r.cls]}.`;
        if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(r.cls) && r.bestSan) txt += ` ${r.bestSan} was best.`;
        body += `{ [%eval ${evs}] ${txt} } `;
      }
    });
    const pgn = head.map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n') + '\n\n' + (body + result).replace(/(.{1,79})(\s|$)/g, '$1\n').trim() + '\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' }));
    a.download = `stockfish-arrow-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.pgn`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------------------------------------------------------------- review panel
  const rvBox = document.createElement('div');
  rvBox.className = 'sfa-rv';
  function graphSvg(rv) {
    const n = rv.fens.length, W = 300, H = 72;
    const xs = (i) => (n > 1 ? (i / (n - 1)) * W : 0);
    const ys = (p) => H - (p / 100) * H;
    let d = `M0,${H}`;
    for (let i = 0; i < n; i++) d += ` L${xs(i).toFixed(1)},${ys(whiteWinAt(rv, i)).toFixed(1)}`;
    d += ` L${W},${H} Z`;
    let dots = '';
    rv.results.forEach((r, i) => {
      if (!['brilliant', 'great', 'mistake', 'miss', 'blunder', 'inaccuracy'].includes(r.cls)) return;
      dots += `<circle cx="${xs(i + 1).toFixed(1)}" cy="${ys(whiteWinAt(rv, i + 1)).toFixed(1)}" r="3.2" fill="${RC[r.cls]}" stroke="#000" stroke-opacity=".35"/>`;
    });
    const sel = rv.sel >= 0 ? `<line x1="${xs(rv.sel + 1)}" x2="${xs(rv.sel + 1)}" y1="0" y2="${H}" class="sfa-gr-sel"/>` : '';
    return `<svg class="sfa-graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><rect width="${W}" height="${H}" class="sfa-gr-bg"/><path d="${d}" class="sfa-gr-w"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" class="sfa-gr-mid"/>${sel}${dots}</svg>`;
  }
  let rvSig = '';
  function renderReview() {
    dock.classList.toggle('sfa-view-review', view === 'review');
    for (const t of dock.querySelectorAll('.sfa-tab')) t.classList.toggle('sfa-on', t.dataset.v === view);
    if (view !== 'review') return;
    const rv = review;
    let h = '';
    if (!rv || rv.error) {
      h = `<div class="sfa-rv-intro"><div class="sfa-rv-ic">${RICON.best}</div><h2>Game Review</h2>` +
        `<p>Stockfish checks every move of this game: accuracy for both players, best moves, mistakes and blunders, with a graph of who was winning.</p>` +
        (rv && rv.error ? `<p class="sfa-rv-err">${esc(rv.error)}</p>` : '') +
        `<button type="button" class="sfa-btn sfa-btn-primary" data-act="start">Start Review</button></div>`;
    } else if (rv.running) {
      const n = rv.fens.length, done = Math.round(rv.progress * n);
      h = `<div class="sfa-rv-intro"><h2>Reviewing…</h2><p>Move ${Math.min(n, done + 1)} of ${n}</p><div class="sfa-prog"><i style="width:${(rv.progress * 100).toFixed(1)}%"></i></div>` +
        `<button type="button" class="sfa-btn" data-act="cancel">Cancel</button></div>`;
    } else {
      const acc = (a) => (a === null || a === undefined ? '–' : a.toFixed(1));
      if (tiltStreak >= 3 && tiltDismissedAt !== tiltStreak) {
        h += `<div class="sfa-tilt"><span>😮\u200d💨 ${tiltStreak} losses in a row — maybe take a short break?</span><button type="button" class="sfa-tilt-x" data-act="tiltdismiss" aria-label="Dismiss">✕</button></div>`;
      }
      h += graphSvg(rv);
      h += `<div class="sfa-rv-acc"><span class="sfa-rv-lab">Accuracy</span><b class="sfa-acc sfa-acc-w">${acc(rv.acc.w)}</b><b class="sfa-acc sfa-acc-b">${acc(rv.acc.b)}</b></div>`;
      h += '<div class="sfa-rv-table">';
      for (const c of RORDER) {
        h += `<div class="sfa-rv-row"><span class="sfa-rv-name" style="color:${RC[c]}">${RL[c]}</span><span class="sfa-rv-n" style="color:${RC[c]}">${rv.counts.w[c] || 0}</span><span class="sfa-rv-ic2">${RICON[c]}</span><span class="sfa-rv-n" style="color:${RC[c]}">${rv.counts.b[c] || 0}</span></div>`;
      }
      h += '</div>';
      if (rvLost(rv)) {
        if (rv.divergence === undefined) { rv.divergence = { loading: true }; triggerDivergence(rv); }
        if (rv.divergence && !rv.divergence.loading) {
          const d = rv.divergence;
          const no = Math.floor(d.ply / 2) + 1 + (d.ply % 2 ? '...' : '.');
          h += `<div class="sfa-tr sfa-tr-diverge"><span class="sfa-tr-k">📖 Left known theory at ${esc(no)} ${esc(d.playedSan)}</span>` +
            `<span class="sfa-tr-sub">Masters here usually play</span><span class="sfa-tr-mv sfa-tr-mv-pick">${esc(d.topSan)}</span>` +
            `<span class="sfa-tr-sub">(${d.pct.toFixed(0)}% of ${d.games.toLocaleString()} master games)</span></div>`;
        }
      }
      if (rv.keyMoments && rv.keyMoments.length) {
        h += '<div class="sfa-km"><div class="sfa-km-hd">Key moments</div>';
        for (const i of rv.keyMoments) {
          const r = rv.results[i], m = rv.moves[i];
          h += `<button type="button" class="sfa-km-it${rv.sel === i ? ' sfa-on' : ''}" data-i="${i}" style="--c:${RC[r.cls]}"><i>${RICON[r.cls]}</i><b>${Math.floor(i / 2) + 1}${m.color === 'w' ? '.' : '...'} ${esc(m.san)}</b><span>${RL[r.cls]}</span></button>`;
        }
        h += '</div>';
      }
      if (rv.sel >= 0) {
        const r = rv.results[rv.sel], m = rv.moves[rv.sel];
        const no = Math.floor(rv.sel / 2) + 1 + (m.color === 'w' ? '.' : '...');
        const verb = { brilliant: 'is brilliant', great: 'is a great move', best: 'is best', excellent: 'is excellent', good: 'is good', book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder' }[r.cls];
        h += `<div class="sfa-rv-sel"><span class="sfa-fb-icon">${RICON[r.cls]}</span><div><b style="color:${RC[r.cls]}">${no} ${esc(m.san)} ${verb}</b>` +
          (r.bestSan && !['best', 'brilliant', 'great', 'book'].includes(r.cls) ? `<span>${esc(r.bestSan)} was best</span>` : '') +
          `<p class="sfa-rv-note">${esc(coachNote(rv, rv.sel))}</p>` +
          (rv.puzzleIds && rv.puzzleIds[rv.sel] ? `<button type="button" class="sfa-btn sfa-btn-primary sfa-btn-sm" data-act="retry" data-id="${rv.puzzleIds[rv.sel]}">↻ Retry this move</button>` : '') +
          `</div></div>`;
      }
      h += '<div class="sfa-rv-moves">';
      for (let i = 0; i < rv.moves.length; i += 2) {
        h += `<div class="sfa-rv-mrow"><span class="sfa-num">${i / 2 + 1}.</span>`;
        for (const j of [i, i + 1]) {
          if (j >= rv.moves.length) { h += '<span></span>'; continue; }
          const r = rv.results[j];
          h += `<button type="button" class="sfa-rv-mv${rv.sel === j ? ' sfa-on' : ''}" data-i="${j}"><i>${RICON[r.cls]}</i>${esc(rv.moves[j].san)}</button>`;
        }
        h += '</div>';
      }
      h += '</div>';
      h += `<div class="sfa-rv-actions"><button type="button" class="sfa-btn" data-act="pgn">Export PGN</button>` +
        `<button type="button" class="sfa-btn" data-act="share">🖼 Share Card</button>` +
        `<button type="button" class="sfa-btn${rv.puzzles ? ' sfa-btn-primary' : ''}" data-act="retryall">↻ Retry mistakes${rv.puzzles ? ` (${rv.puzzles})` : ''}</button>` +
        `<button type="button" class="sfa-btn" data-act="stats">Stats</button>` +
        `<button type="button" class="sfa-btn" data-act="start">Review again</button></div>`;
    }
    if (h !== rvSig) { rvBox.innerHTML = h; rvSig = h; }
  }
  rvBox.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('[data-act], .sfa-rv-mv, .sfa-km-it, .sfa-graph');
    if (!b) return;
    if (b.classList.contains('sfa-graph')) {
      if (!review || !review.results) return;
      const r = b.getBoundingClientRect();
      const i = Math.round(((e.clientX - r.left) / r.width) * (review.fens.length - 1)) - 1;
      review.sel = Math.max(0, Math.min(review.moves.length - 1, i));
      renderReview();
      const el = rvBox.querySelector('.sfa-rv-mv.sfa-on');
      if (el) el.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (b.classList.contains('sfa-rv-mv') || b.classList.contains('sfa-km-it')) {
      review.sel = +b.dataset.i; renderReview();
      const el = rvBox.querySelector('.sfa-rv-mv.sfa-on'); if (el) el.scrollIntoView({ block: 'nearest' });
      return;
    }
    const act = b.dataset.act;
    if (act === 'start') startReview();
    else if (act === 'cancel') { review = null; jobQueue.length = 0; renderReview(); }
    else if (act === 'pgn') exportPgn();
    else if (act === 'puzzles') chrome.runtime.sendMessage({ type: 'open-puzzles' }).catch(() => {});
    else if (act === 'retry') chrome.runtime.sendMessage({ type: 'open-puzzles', id: b.dataset.id }).catch(() => {});
    else if (act === 'retryall') chrome.runtime.sendMessage({ type: 'open-puzzles', game: review.gk }).catch(() => {});
    else if (act === 'stats') chrome.runtime.sendMessage({ type: 'open-stats' }).catch(() => {});
    else if (act === 'share') shareCard(review);
    else if (act === 'tiltdismiss') { tiltDismissedAt = tiltStreak; renderReview(); }
  });

  // ---------------------------------------------------------------- render
  function render() {
    if (!settings.enabled || !pos) {
      setArrows([]);
      renderHints(null);
      setPieceGlow(null);
      fxLayer.innerHTML = '';
      if (dimSquares.length) { dimSquares = []; syncDim(); }
      renderDock();
      return;
    }
    updateExplanation();
    trackRepertoire();
    trackOpponent();
    maybeTablebase();
    maybeThreat();
    if (view === 'explorer') { explorerPreview = null; renderExplorer(); }
    const cls = expl && expl.uci === (lines[1] && lines[1].pv[0]) ? expl.cls : null;
    // a chime when Stockfish finds a brilliant or great move
    if ((cls === 'brilliant' || cls === 'great') && chimeKey !== pos.fen && !hintHidden()) { chimeKey = pos.fen; chime(cls); }
    // line player: show the line instead of the usual arrows
    if (lp.k && lp.fen === pos.fen) {
      renderHints(null);
      setPieceGlow(null);
      lpRender();
      if (settings.showEval) renderDock();
      return;
    }
    if (dimSquares.length) { dimSquares = []; syncDim(); }
    if (!hov.sq) fxLayer.innerHTML = '';
    // hint first: only outline the piece to move
    if (hintHidden()) {
      const hintMode = settings.arrowMode || 'both';
      const hintBest = lines[1] && lines[1].pv[0];
      const hintNat = hintMode === 'natural' && hintBest ? naturalMoveFor(pos.fen) : null;
      const bm = hintNat || hintBest;
      setArrows([]);
      renderHints(bm, null, true);
      setPieceGlow(bm ? bm.slice(0, 2) : null, hintNat ? '#1fe8e8' : CLASS_COLOR.best, null);
      if (settings.showEval) renderDock();
      return;
    }
    // Arrow mode decides what fills the "primary" slot: the engine's own top line ('best', the
    // classic view), the engine's line plus a secondary cyan natural-move suggestion ('both', the
    // default since v7.10), or the natural/style pick alone, drawn with full primary weight and no
    // engine line in sight at all ('natural') — for someone who'd rather just see the realistic
    // move than be shown the computer-optimal one every time.
    const mode = settings.arrowMode || 'both';
    const engineBest = lines[1] && lines[1].pv[0];
    const ratedPick = settings.hintMode === 'rated' ? ratedMoveFor(pos.fen) : null;
    const ratedDiffers = !!(ratedPick && engineBest && ratedPick !== engineBest);
    const primaryBest = ratedPick || engineBest;
    const nat = mode !== 'best' && engineBest ? naturalMoveFor(pos.fen) : null;
    const list = [];
    const pushThreat = () => {
      if (settings.threats === false) return;
      const tu = expl && expl.threat && cls ? expl.threat : threat && threat.fen === pos.fen ? threat.uci : null;
      if (tu) list.push({ uci: tu, color: THREAT_COLOR, opacity: 0.75, width: 10, threat: true });
    };
    if (mode === 'natural' && nat) {
      pushThreat();
      list.push({ uci: nat, color: '#1fe8e8', opacity: 0.95, width: 17, best: true, rank: 1, natural: true });
    } else {
      for (let k = settings.multipv || 1; k >= 1; k--) {
        const l = lines[k];
        if (k === 1) pushThreat();
        if (!l || !l.pv[0]) continue;
        const best = k === 1;
        const rated = best && ratedDiffers;
        list.push({
          uci: best ? primaryBest : l.pv[0],
          color: best ? (rated ? '#e0a830' : bestColorFor(cls)) : (PALETTES[settings.arrowTheme] || [0].concat(ARROW_ALT))[k - 1],
          opacity: best ? 0.95 : 0.7,
          width: best ? 17 : 12,
          best,
          rank: k,
          rated: rated || undefined,
        });
      }
      if (mode === 'both' && nat && nat !== primaryBest) list.push({ uci: nat, color: '#1fe8e8', opacity: 0.9, width: 13, natural: true });
    }
    if (view === 'explorer' && explorerPreview) list.push({ uci: explorerPreview, color: '#4a90d9', opacity: 0.85, width: 14, explorer: true });
    setArrows(list);
    const usingNatural = mode === 'natural' && !!nat;
    const bm = usingNatural ? nat : primaryBest;
    const effectiveCls = usingNatural || ratedDiffers ? null : cls; // a quality badge (Brilliant!, Great) only ever describes the engine's own line, never a rating-matched substitute
    const primaryColor = usingNatural ? '#1fe8e8' : ratedDiffers ? '#e0a830' : bestColorFor(effectiveCls);
    renderHints(bm, effectiveCls);
    if (settings.fxOutline === false) setPieceGlow(null);
    else setPieceGlow(bm ? bm.slice(0, 2) : null, primaryColor, bm && pieceElAt(bm.slice(2, 4)) ? bm.slice(2, 4) : null);
    // a short pulse of light travels the best-move arrow once per new suggestion, so the line
    // reads as a living hint rather than a static mark — not on every render, just when it changes
    const fk = (bm || '') + '|' + flipped;
    if (bm && fk !== flowKey && vfxOn() && VFX.arrowFlow && !hintHidden()) {
      flowKey = fk;
      const a = squareCenter(bm.slice(0, 2)), b = squareCenter(bm.slice(2, 4));
      const df = Math.abs(FILES.indexOf(bm[0]) - FILES.indexOf(bm[2])), dr = Math.abs(+bm[1] - +bm[3]);
      const knight = (df === 1 && dr === 2) || (df === 2 && dr === 1);
      const path = knight ? [a, Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? [b[0], a[1]] : [a[0], b[1]], b] : [a, b];
      VFX.arrowFlow(path, primaryColor);
    } else if (!bm) flowKey = '';
    if (settings.showEval) renderDock();
  }

  // ---------------------------------------------------------------- engine messages
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.job) return onJobMessage(msg);
    if (!msg || !pos || msg.reqId !== reqId || msg.fen !== pos.fen) return;
    if (msg.type === 'engine-info') {
      // a search resumed after a review/hover job starts shallow again: keep the deeper line we had
      const old = lines[msg.multipv];
      if (old && msg.depth < old.depth) return;
      lines[msg.multipv] = { depth: msg.depth, cp: msg.cp, mate: msg.mate, pv: msg.pv };
      if (msg.multipv === 1 && msg.pv && msg.pv[0]) trackMoveTiming(msg.fen, msg.depth, msg.pv[0]);
      if (msg.multipv === 1 && pendingGuard && (msg.depth >= 12 || searchDone)) judgeBlunderGuard();
      render();
    } else if (msg.type === 'engine-best') {
      searchDone = true;
      render();
    }
  });

  // ---------------------------------------------------------------- main loop
  // A board change is only trusted once it reads the same twice in a row, so half-finished
  // animations and drags never get analysed.
  let candidate = '', stableTimer = 0;

  function clearPosition() {
    pos = null;
    lines = {};
    searchDone = false;
    render();
  }

  // Board reading has to survive whatever a site's markup throws at it, forever, on every tab,
  // for as long as the tab is open. A single uncaught exception inside the real reader — a null
  // deref from a half-updated DOM, a site's own script fighting us for the same frame, anything
  // we didn't anticipate — must never kill the surrounding loop, or the extension goes silent
  // until the page is reloaded with no way for the user to know why. So `refresh` is a thin,
  // never-throwing shell around the real logic in `refreshImpl`.
  let lastGoodRefresh = Date.now();
  function refresh(force) {
    try {
      refreshImpl(force);
      lastGoodRefresh = Date.now();
    } catch (e) {
      console.error('[Stockfish Arrow] board read failed, recovering on the next tick', e);
    }
  }
  function refreshImpl(force) {
    if (!settings.enabled) {
      if (pos) chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {});
      clearPosition();
      return;
    }
    const board = findBoard();
    if (board !== boardEl) { boardEl = board; watchBoard(); }
    if (!board) return;

    const state = SITE === 'lichess' ? readLichess(board) : SITE === 'chesscom' ? readChessCom(board) : readGeneric(board);
    if (!state || state.dragging) return;
    const flipChanged = flipped !== state.flipped;
    flipped = state.flipped;

    const sig = gridToPlacement(state.grid) + (state.lastTo ? state.lastTo.join('') : '') + (state.flipped ? 'F' : '');
    if (sig !== candidate) {
      candidate = sig;
      clearTimeout(stableTimer);
      stableTimer = setTimeout(() => refresh(force), 70);
      return;
    }

    const next = resolvePosition(state);
    if (!next) return;
    if (pos && next.fen === pos.fen && !force) {
      if (flipChanged) render();
      return;
    }
    if (next.exact) lastExact = next.fen;

    next.stm = next.fen.split(' ')[1];
    // opening name, like Chess.com's opening bar: deepest known position in the game so far
    const known = Explain ? Explain.openingFor(next.hist || [next.fen], OPENINGS) : null;
    if (known) openingName = known[1];
    else if (next.hist || !next.exact || placementOf(next.fen) === START) openingName = '';
    const prevPos = pos;
    if (prevPos) trackClock(prevPos.fen, prevPos.stm === 'w' ? 'w' : 'b');
    else { clockNote = ''; const c = readClocks(); clockHist = c ? { ...c, t: Date.now() } : null; timeLog = []; }
    // blunder guard: before we throw away this position's analysis, remember the win% it had for
    // whoever is about to move, so once the post-move search comes back we can tell how much of
    // it they just gave away. Only arms when it was actually my move, and only when the engine
    // had already found a line here (so we have something real to compare against).
    if (prevPos && settings.blunderGuard !== false && prevPos.stm === myColorGuess() && lines[1] && lines[1].pv && lines[1].pv[0]) {
      pendingGuard = { moverColor: prevPos.stm, preWin: stmWin(lines[1]), fenBefore: prevPos.fen, bestPv: lines[1].pv[0] };
    } else {
      pendingGuard = null;
    }
    if (prevPos && placementOf(next.fen) === START) regretThisGame = 0; // a fresh game started
    if (prevPos && prevPos.stm === myColorGuess()) { try { checkRegret(prevPos.fen, moveFromTo(prevPos.fen, next.fen)); } catch (_) {} }
    blunderAlert = null;
    pos = next;
    dock.dataset.fen = pos.fen;
    if (!flipChanged) try { boardFx(prevPos, next); } catch (_) {}
    lines = {};
    searchDone = false;
    expl = null;
    explKey = '';
    expanded.clear();
    revealed = false;
    lpReset();
    hoverClear();
    reqId++;
    render();

    let over = false;
    try { const g = new Chess(pos.fen); over = g.isGameOver(); } catch (_) {}
    if (over) {
      chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {});
      searchDone = true;
      maybeCelebrateWin(pos.fen);
      render();
      return;
    }
    if (engineBusy()) { liveWaiting = true; return; } // a review/hover search is running; we resume after it
    chrome.runtime
      .sendMessage({ type: 'analyze', reqId, fen: pos.fen, depth: settings.depth, multipv: liveMultipv() })
      .catch(() => {});
  }

  // React the instant the board changes, with a slow poll as a safety net.
  let observer = null, kick = 0;
  function watchBoard() {
    if (observer) observer.disconnect();
    if (!boardEl) return;
    const strip = (v) => (v || '').replace(/\s*sfa-piece-[\w-]+/g, '').replace(/\s*--sfa-[\w-]+:[^;]*;?/g, '').trim();
    observer = new MutationObserver((muts) => {
      // ignore the piece glow we put on the site's own piece element
      muts = muts.filter((m) => !(m.type === 'attributes' && strip(m.oldValue) === strip(m.target.getAttribute(m.attributeName))));
      if (!muts.length) return;
      // ignore our own layers
      if (muts.every((m) => hintLayer.contains(m.target) || badgeLayer.contains(m.target) || fxLayer.contains(m.target) || boardSvg.contains(m.target) || m.target === boardEl && [...m.addedNodes, ...m.removedNodes].every((n) => n === hintLayer || n === boardSvg || n === badgeLayer || n === fxLayer))) return;
      clearTimeout(kick);
      kick = setTimeout(() => refresh(false), 30);
    });
    observer.observe(boardEl, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style'] });
  }
  // Chrome throttles timers hard in a background tab, so the poll loop below can fall minutes
  // behind while you're tabbed away. The instant you come back, force a fresh read right away
  // rather than waiting for a throttled timer to eventually catch up — the whole point of the
  // extension is that the arrow is right the moment you're looking at it.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  // Same back-off as the layer loop above: a safety-net poll every 400ms is fine on chess.com/
  // lichess where a board is essentially always there, but on a generic page under a broad
  // manifest match most tabs never have one, so we slow way down after a few seconds of nothing.
  let pollIdleSince = 0;
  (function poll() {
    // The observer already reacts within ~30ms of any real DOM change; if one just ran, this
    // tick's own board read would only re-read the same, unchanged DOM. Skipping it cuts the
    // redundant work in half on busy pages without weakening the safety net at all, since the
    // net is only there for changes the observer missed, not for change it only just caught.
    if (Date.now() - lastGoodRefresh > 150) refresh(false);
    const present = boardEl && document.contains(boardEl);
    let delay = 400;
    if (SITE === 'generic') {
      if (present) pollIdleSince = 0;
      else { if (!pollIdleSince) pollIdleSince = Date.now(); if (Date.now() - pollIdleSince > 5000) delay = 5000; }
    }
    setTimeout(poll, delay);
  })();
})();
