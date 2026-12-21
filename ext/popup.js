// Stockfish Arrow v7.2 — popup (styled like Chess.com's settings, follows your Chess.com theme)
const DEFAULTS = {
  enabled: true, depth: 16, multipv: 1, side: 'auto', showEval: true, explain: true, threats: true, arrowMode: 'both', naturalStyle: 'popular', winVideo: true, clockAwareness: true, blunderGuard: true, opponentScouting: true, moveTiming: true,
  hintMode: 'full', hover: true, trainer: true, sounds: true, reviewDepth: 12,
  arrowTheme: 'neon', panelTheme: 'site', fxComet: true, fxSparkles: true, fxGhost: true, fxOutline: true, fxBoard: true, fxSound: true, fxVol: 70, bestColor: '',
};
const SWITCHES = ['enabled', 'showEval', 'explain', 'threats', 'hover', 'trainer', 'sounds', 'fxComet', 'fxSparkles', 'fxGhost', 'fxOutline', 'fxBoard', 'fxSound', 'winVideo', 'clockAwareness', 'blunderGuard', 'opponentScouting', 'moveTiming'];
const SELECTS = { multipv: Number, side: String, hintMode: String, reviewDepth: Number, arrowTheme: String, panelTheme: String, naturalStyle: String, arrowMode: String };
const $ = (id) => document.getElementById(id);
const save = (o) => chrome.storage.sync.set(o);

// Match the theme you last used on Chess.com (dark or light).
function applyTheme(t) {
  document.documentElement.classList.toggle('light-mode', t === 'light');
  document.documentElement.classList.toggle('dark-mode', t !== 'light');
}
chrome.storage.local.get({ ccTheme: 'dark' }, (l) => applyTheme(l.ccTheme));
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.ccTheme) applyTheme(c.ccTheme.newValue);
  if (area === 'local' && c.sfaTheme) showSync(c.sfaTheme.newValue);
});

// Your Chess.com Board & Pieces theme, read by the panel on chess.com
function showSync(t) {
  $('ccSync').checked = !t || t.sync !== false;
  const prev = $('ccPrev');
  if (!t || !t.pieces || !t.pieces.wp) {
    prev.style.background = '#ebecd0';
    prev.innerHTML = '';
    return;
  }
  prev.style.background = t.board ? `url("${t.board}") 0 0 / 400% 400% no-repeat` : t.light;
  const P = (c) => `<img src="${t.pieces[c]}" alt="">`;
  prev.innerHTML = P('wk').replace('<img', '<img style="left:0;top:50%"') + P('bq').replace('<img', '<img style="left:50%;top:0"');
  $('ccThemeName').textContent = t.sync === false ? 'Synced theme (off)' : 'Synced from Chess.com';
  const ago = t.at ? Math.max(0, Math.round((Date.now() - t.at) / 60000)) : null;
  $('ccThemeSub').textContent = 'Board, pieces, colours and sounds' + (ago == null ? '' : ago < 1 ? ' · just now' : ` · ${ago} min ago`);
}
chrome.storage.local.get({ sfaTheme: null }, (l) => showSync(l.sfaTheme));
setTimeout(() => {
  $('ccSync').addEventListener('change', (e) => {
    chrome.storage.local.get({ sfaTheme: null }, (l) => {
      const t = l.sfaTheme || {};
      t.sync = e.target.checked;
      chrome.storage.local.set({ sfaTheme: t });
    });
  });
}, 0);

// Keep the depth list valid even if an older version saved an odd depth.
function setDepth(d) {
  const sel = $('depth');
  if (![...sel.options].some((o) => +o.value === +d)) {
    const o = document.createElement('option');
    o.value = d;
    o.textContent = d;
    sel.add(o, [...sel.options].find((x) => +x.value > +d) || null);
  }
  sel.value = String(d);
}

function setSwatch(c) {
  for (const b of $('bestColor').children) b.classList.toggle('on', b.dataset.c === (c || ''));
}

chrome.storage.sync.get(DEFAULTS, (s) => {
  for (const k of SWITCHES) $(k).checked = s[k] !== false;
  for (const k in SELECTS) $(k).value = String(s[k]);
  setDepth(s.depth);
  setSwatch(s.bestColor);
  setVol(s.fxVol ?? 70);
});

for (const k of SWITCHES) $(k).addEventListener('change', (e) => save({ [k]: e.target.checked }));
for (const k in SELECTS) $(k).addEventListener('change', (e) => save({ [k]: SELECTS[k](e.target.value) }));
$('depth').addEventListener('change', (e) => save({ depth: +e.target.value }));
function setVol(v) { const el = $('fxVol'); el.value = v; el.style.setProperty('--p', v + '%'); $('fxVolOut').textContent = v; }
$('fxVol').addEventListener('input', (e) => { setVol(+e.target.value); save({ fxVol: +e.target.value }); });
$('bestColor').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) save({ bestColor: b.dataset.c });
});
$('scanBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (/^(chrome|edge|about|chrome-extension):/.test(tab.url || '') || /chromewebstore\.google\.com|chrome\.google\.com\/webstore/.test(tab.url || '')) {
    $('scanMsg').textContent = 'Chrome doesn’t let extensions run on this page. Open the tab with the board and try again.';
    return;
  }
  const res = await chrome.runtime.sendMessage({ type: 'scan-start', tabId: tab.id }).catch((e) => ({ ok: false, error: String(e) }));
  if (res && res.ok) window.close();
  else $('scanMsg').textContent = 'Couldn’t start Scan here: ' + ((res && res.error) || 'unknown error');
});
$('openPuzzles').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('puzzles.html') }));
$('openStats').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('stats.html') }));

// region opening picker (stored in local, like the other one-off keys content.js reads directly)
chrome.storage.local.get({ sfaRegionOpening: '' }, (l) => { $('regionOpening').value = l.sfaRegionOpening || ''; });
let regionSaveTimer = null;
$('regionOpening').addEventListener('input', () => {
  clearTimeout(regionSaveTimer);
  regionSaveTimer = setTimeout(() => chrome.storage.local.set({ sfaRegionOpening: $('regionOpening').value.trim() }), 400);
});
$('clearRegionOpening').addEventListener('click', () => {
  $('regionOpening').value = '';
  chrome.storage.local.set({ sfaRegionOpening: '' });
});

chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'sync') return;
  for (const k of SWITCHES) if (c[k]) $(k).checked = c[k].newValue !== false;
  for (const k in SELECTS) if (c[k]) $(k).value = String(c[k].newValue);
  if (c.depth) setDepth(c.depth.newValue);
  if (c.bestColor) setSwatch(c.bestColor.newValue);
});
