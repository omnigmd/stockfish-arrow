// Stockfish Arrow — hands your synced Chess.com theme (board, pieces, colours) to the
// Stockfish Arrow website, so its boards look like yours. Nothing else is shared.
(() => {
  'use strict';
  const send = (t) => {
    const slim = t ? { sync: t.sync, board: t.board, light: t.light, dark: t.dark, hl: t.hl, pieces: t.pieces } : null;
    window.postMessage({ type: 'sfa-theme', theme: slim }, location.origin);
  };
  chrome.storage.local.get({ sfaTheme: null }, (l) => send(l.sfaTheme));
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.sfaTheme) send(ch.sfaTheme.newValue); });
})();
