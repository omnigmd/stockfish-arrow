// Stockfish Arrow v7.2 — popup (styled like Chess.com's settings, follows your Chess.com theme)
const DEFAULTS = {
  enabled: true, depth: 16, multipv: 1, side: 'auto', showEval: true, explain: true, threats: true, arrowMode: 'both', naturalStyle: 'popular', winVideo: true, clockAwareness: true, blunderGuard: true, opponentScouting: true, moveTiming: true,
  hintMode: 'full', hintElo: 1200, hover: true, trainer: true, sounds: true, speakBlunders: false, reviewDepth: 12, commentary: 'off', commentaryStyle: 'classic',
  arrowTheme: 'neon', panelTheme: 'site', fxComet: true, fxSparkles: true, fxGhost: true, fxOutline: true, fxBoard: true, fxSound: true, fxVol: 70, bestColor: '',
};
const SWITCHES = ['enabled', 'showEval', 'explain', 'threats', 'hover', 'trainer', 'sounds', 'fxComet', 'fxSparkles', 'fxGhost', 'fxOutline', 'fxBoard', 'fxSound', 'winVideo', 'clockAwareness', 'blunderGuard', 'opponentScouting', 'moveTiming', 'speakBlunders'];
const SELECTS = { multipv: Number, side: String, hintMode: String, reviewDepth: Number, arrowTheme: String, panelTheme: String, naturalStyle: String, arrowMode: String, commentary: String, commentaryStyle: String };
const $ = (id) => document.getElementById(id);

// Clear the "what's new" toolbar badge (if any) the moment the popup opens.
chrome.runtime.sendMessage({ type: 'seen-version' }).catch(() => {});

// Per-site settings profile: a handful of look/feel settings (arrow style, theme, hints) can be
// set differently per site. activeHost/siteProfileOn are filled in once the active tab is known
// (see the IIFE below); until then, saves just go to the usual global settings.
const SITE_OVERRIDE_KEYS = ['arrowTheme', 'panelTheme', 'naturalStyle', 'hintMode', 'hintElo', 'bestColor', 'arrowMode'];
let activeHost = '', siteProfileOn = false;
function saveSiteOverridePatch(patch) {
  if (!siteProfileOn || !activeHost) return;
  chrome.storage.sync.get({ sfaSiteOverrides: {} }, (l) => {
    const all = l.sfaSiteOverrides || {};
    all[activeHost] = { ...(all[activeHost] || {}), ...patch };
    chrome.storage.sync.set({ sfaSiteOverrides: all });
  });
}
const save = (o) => {
  chrome.storage.sync.set(o);
  const patch = {};
  for (const k in o) if (SITE_OVERRIDE_KEYS.includes(k)) patch[k] = o[k];
  if (Object.keys(patch).length) saveSiteOverridePatch(patch);
};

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

function setHintElo(v) { const el = $('hintElo'); el.value = v; el.style.setProperty('--p', ((v - 400) / (2800 - 400)) * 100 + '%'); $('hintEloOut').textContent = v; }
function syncHintEloRow(mode) { $('hintEloRow').hidden = mode !== 'rated'; }
function syncCommentaryRow(mode) { $('commentaryStyleRow').hidden = mode !== 'all'; }

chrome.storage.sync.get(DEFAULTS, (s) => {
  for (const k of SWITCHES) $(k).checked = s[k] !== false;
  for (const k in SELECTS) $(k).value = String(s[k]);
  setDepth(s.depth);
  setSwatch(s.bestColor);
  setVol(s.fxVol ?? 70);
  setHintElo(s.hintElo ?? 1200);
  syncHintEloRow(s.hintMode);
  syncCommentaryRow(s.commentary);
});

for (const k of SWITCHES) $(k).addEventListener('change', (e) => save({ [k]: e.target.checked }));
for (const k in SELECTS) $(k).addEventListener('change', (e) => {
  save({ [k]: SELECTS[k](e.target.value) });
  if (k === 'hintMode') syncHintEloRow(e.target.value);
  if (k === 'commentary') syncCommentaryRow(e.target.value);
});
$('depth').addEventListener('change', (e) => save({ depth: +e.target.value }));
$('hintElo').addEventListener('input', (e) => { setHintElo(+e.target.value); save({ hintElo: +e.target.value }); });
function setVol(v) { const el = $('fxVol'); el.value = v; el.style.setProperty('--p', v + '%'); $('fxVolOut').textContent = v; }
$('fxVol').addEventListener('input', (e) => { setVol(+e.target.value); save({ fxVol: +e.target.value }); });
$('bestColor').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) save({ bestColor: b.dataset.c });
});
// "Activate on this page": only useful on a site that isn't already auto-matched (chess.com,
// lichess.org, or anywhere already turned on this tab), so hide it there instead of offering a
// button that would do nothing.
(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = (tab && tab.url) || '';
  let host = '';
  try { host = new URL(url).hostname; } catch (_) {}
  const autoMatched = /(^|\.)lichess\.org$/.test(host) || /(^|\.)chess\.com$/.test(host);
  const unsupportedPage = /^(chrome|edge|about|chrome-extension):/.test(url) || /chromewebstore\.google\.com|chrome\.google\.com\/webstore/.test(url);
  if (autoMatched || unsupportedPage || !tab) { $('activateWrap').style.display = 'none'; }
  else {
    $('activateBtn').addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({ type: 'activate-here', tabId: tab.id }).catch((e) => ({ ok: false, error: String(e) }));
      if (res && res.ok) { $('activateMsg').textContent = 'Activated — look for the dock on the page.'; }
      else $('activateMsg').textContent = 'Couldn’t activate here: ' + ((res && res.error) || 'unknown error');
    });
  }

  // Per-site settings profile
  if (host) {
    $('siteProfileHost').textContent = host;
    chrome.storage.sync.get({ sfaSiteOverrides: {} }, (l) => {
      activeHost = host;
      siteProfileOn = !!(l.sfaSiteOverrides || {})[host];
      $('siteProfile').checked = siteProfileOn;
    });
    $('siteProfile').addEventListener('change', (e) => {
      siteProfileOn = e.target.checked;
      chrome.storage.sync.get({ sfaSiteOverrides: {}, ...Object.fromEntries(SITE_OVERRIDE_KEYS.map((k) => [k, DEFAULTS[k]])) }, (l) => {
        const all = l.sfaSiteOverrides || {};
        if (siteProfileOn) {
          // start the site's profile from whatever's in effect globally right now
          all[host] = Object.fromEntries(SITE_OVERRIDE_KEYS.map((k) => [k, l[k]]));
        } else {
          delete all[host];
        }
        chrome.storage.sync.set({ sfaSiteOverrides: all });
      });
    });
  } else {
    document.querySelector('.sec:has(#siteProfile)')?.style.setProperty('display', 'none');
  }
})();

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
$('openEndgames').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('endgames.html') }));
$('openRush').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('puzzles.html') + '?rush=1' }));
$('openOverlay').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('overlay.html') }));
// the download site's own paste-FEN/PGN analysis board — fully responsive, works on a phone
// with no extension installed, so it's the real "mobile companion" rather than a new page to maintain
$('openMobile').addEventListener('click', () => chrome.tabs.create({ url: 'https://omnigmd.github.io/stockfish-arrow/#review' }));
chrome.storage.local.get({ sfaRushLog: [] }, (l) => {
  const log = l.sfaRushLog || [];
  if (!log.length) return;
  const today = new Date().toDateString();
  const todays = log.filter((r) => new Date(r.date).toDateString() === today);
  const best = log.reduce((a, b) => (b.solved > a.solved ? b : a), log[0]);
  $('rushSub').textContent = todays.length
    ? `Today: ${Math.max(...todays.map((r) => r.solved))}/${todays[0].total} · Best ever: ${best.solved}/${best.total}`
    : `Best ever: ${best.solved}/${best.total} · Play today's rush`;
});

// region/opening picker (stored in local, like the other one-off keys content.js reads directly).
// Searches the full ~3,300-entry opening database (name or ECO code) plus the country/state list
// content.js already knows how to resolve; content.js does the actual move-list resolution, this
// is just a search-as-you-type picker over the same data so you can browse instead of guessing.
chrome.storage.local.get({ sfaRegionOpening: '' }, (l) => { $('regionOpening').value = l.sfaRegionOpening || ''; });
const ALL_OPENINGS_PICKER = globalThis.SFA_ALL_OPENINGS || [];
const REGION_NAMES = Array.from(document.querySelectorAll('#sfaRegionList option')).map((o) => o.value);
function setRegionOpening(value) {
  $('regionOpening').value = value;
  chrome.storage.local.set({ sfaRegionOpening: value });
  hideSuggest();
}
function hideSuggest() { $('regionSuggest').hidden = true; }
function regionMatches(query) {
  const q = query.trim().toLowerCase();
  const out = [];
  if (!q) {
    // nothing typed yet: offer a plain browsable list (countries/states first, a handful of openings)
    for (const r of REGION_NAMES.slice(0, 15)) out.push({ label: r, sub: 'Country/state', value: r });
    for (const o of ALL_OPENINGS_PICKER.slice(0, 15)) out.push({ label: o.name, sub: o.eco, value: o.name });
    return out;
  }
  for (const r of REGION_NAMES) if (r.toLowerCase().includes(q)) out.push({ label: r, sub: 'Country/state', value: r });
  const ecoMode = /^[a-e]\d{0,2}$/i.test(q);
  for (const o of ALL_OPENINGS_PICKER) {
    if (out.length >= 40) break;
    if (ecoMode ? o.eco.toLowerCase().startsWith(q) : o.name.toLowerCase().includes(q)) out.push({ label: o.name, sub: o.eco, value: o.name });
  }
  return out.slice(0, 40);
}
function renderSuggest() {
  const matches = regionMatches($('regionOpening').value);
  const box = $('regionSuggest');
  box.innerHTML = matches.length
    ? matches.map((m) => `<div class="combo-item" data-v="${m.value.replace(/"/g, '&quot;')}"><b>${m.label}</b><small>${m.sub}</small></div>`).join('')
    : '<div class="combo-empty">No matches</div>';
  box.hidden = false;
}
$('regionOpening').addEventListener('input', renderSuggest);
$('regionOpening').addEventListener('focus', renderSuggest);
$('regionSuggest').addEventListener('mousedown', (e) => {
  const item = e.target.closest('.combo-item');
  if (item) { e.preventDefault(); setRegionOpening(item.dataset.v); }
});
document.addEventListener('click', (e) => { if (!$('regionCombo').contains(e.target)) hideSuggest(); });
$('clearRegionOpening').addEventListener('click', () => setRegionOpening(''));

chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'sync') return;
  for (const k of SWITCHES) if (c[k]) $(k).checked = c[k].newValue !== false;
  for (const k in SELECTS) if (c[k]) $(k).value = String(c[k].newValue);
  if (c.depth) setDepth(c.depth.newValue);
  if (c.bestColor) setSwatch(c.bestColor.newValue);
  if (c.hintElo) setHintElo(c.hintElo.newValue);
  if (c.hintMode) syncHintEloRow(c.hintMode.newValue);
  if (c.commentary) syncCommentaryRow(c.commentary.newValue);
});
