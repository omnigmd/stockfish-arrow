// Stockfish Arrow — Chess.com theme sync for the extension's own pages.
// The panel on chess.com reads your board, pieces, colours, background and sound set from
// Chess.com's own --theme-* variables and saves them as `sfaTheme`. This file applies that
// theme to the puzzles, stats and popup pages, and keeps them in step when you change it.
(() => {
  'use strict';
  const DEFAULT_PIECES = globalThis.SFA_PIECES || {};
  const listeners = [];
  const SKIN = {
    theme: null,
    // the picture for a piece code like 'wp' or 'bk': your Chess.com set if synced
    piece(code) {
      const t = SKIN.theme;
      return (t && t.sync !== false && t.pieces && t.pieces[code]) || DEFAULT_PIECES[code] || '';
    },
    colors() {
      const t = SKIN.theme;
      return (t && t.sync !== false && t.light && t.dark) ? { light: t.light, dark: t.dark, hl: t.hl || '#ffff33' } : { light: '#ebecd0', dark: '#739552', hl: '#ffff33' };
    },
    board() { const t = SKIN.theme; return (t && t.sync !== false && t.board) || ''; },
    sound(name) { const t = SKIN.theme; return (t && t.sync !== false && t.sounds && t.sounds[name]) || ''; },
    play(name) {
      const url = SKIN.sound(name);
      if (!url) return;
      try { const a = new Audio(url); a.volume = 0.6; a.play().catch(() => {}); } catch (_) {}
    },
    onChange(cb) { listeners.push(cb); if (SKIN.theme) cb(SKIN.theme); },
  };
  globalThis.SFA_SKIN = SKIN;

  function apply(t) {
    SKIN.theme = t || null;
    const s = document.documentElement.style;
    const c = SKIN.colors(), b = SKIN.board();
    s.setProperty('--sq-l', c.light);
    s.setProperty('--sq-d', c.dark);
    s.setProperty('--sq-hl', c.hl);
    s.setProperty('--board-img', b ? `url("${b}")` : 'none');
    document.documentElement.classList.toggle('sfa-has-board', !!b);
    if (t && t.sync !== false && t.bg) s.setProperty('--cc-page-bg', t.bg); else s.removeProperty('--cc-page-bg');
    for (const cb of listeners) { try { cb(SKIN.theme); } catch (_) {} }
  }

  if (globalThis.chrome && chrome.storage) {
    chrome.storage.local.get({ sfaTheme: null }, (l) => apply(l.sfaTheme));
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.sfaTheme) apply(ch.sfaTheme.newValue); });
  }
})();
