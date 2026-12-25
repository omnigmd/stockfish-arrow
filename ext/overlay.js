// Stockfish Arrow — stream overlay. Open this page in its own browser tab (not inside OBS itself
// — OBS's Browser Source can't see an installed Chrome extension's data) and add it to your scene
// as a Window Capture of that tab, cropped to taste. It stays live via chrome.storage, updated by
// the content script on whatever Chess.com/Lichess tab you're playing on.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const STALE_MS = 6000;

  function scoreText(data) {
    if (data.mate !== null && data.mate !== undefined) return (data.mate > 0 ? '+M' : '-M') + Math.abs(data.mate);
    const v = (data.cp || 0) / 100;
    return (v >= 0 ? '+' : '') + v.toFixed(2);
  }
  // 0-100, white's share of the bar, clamped — same curve feel as the in-page eval bar
  function barPct(data) {
    if (data.mate !== null && data.mate !== undefined) return data.mate > 0 ? 100 : 0;
    const cp = data.cp || 0;
    const pct = 50 + 50 * (2 / (1 + Math.exp(-0.004 * cp)) - 1);
    return Math.max(2, Math.min(98, pct));
  }

  function render(data) {
    const wrap = $('wrap');
    if (!data || Date.now() - data.t > STALE_MS) {
      wrap.innerHTML = '<div class="idle" id="idle">Waiting for a game… open Chess.com or Lichess with Stockfish Arrow on.</div>';
      return;
    }
    const pct = barPct(data);
    const scoreCls = (data.mate !== null && data.mate !== undefined ? data.mate < 0 : (data.cp || 0) < 0) ? ' b' : '';
    wrap.innerHTML =
      `<div class="bar"><i style="height:${pct.toFixed(1)}%"></i></div>` +
      `<div class="mid">` +
      `<span class="score${scoreCls}">${esc(scoreText(data))}</span>` +
      `<span class="best">${data.bestSan ? 'Best: ' + esc(data.bestSan) : ''}</span>` +
      `<span class="meta">depth ${data.depth || 0} · ${esc(data.engineName || 'Stockfish')}${data.opening ? ' · ' + esc(data.opening) : ''}</span>` +
      `</div>`;
  }

  chrome.storage.local.get({ sfaLiveBroadcast: null }, (l) => render(l.sfaLiveBroadcast));
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.sfaLiveBroadcast) render(c.sfaLiveBroadcast.newValue); });
  // in case the tab being played on closes/goes idle, time out the display rather than freezing
  setInterval(() => { chrome.storage.local.get({ sfaLiveBroadcast: null }, (l) => render(l.sfaLiveBroadcast)); }, 2000);
})();
