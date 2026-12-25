// Stockfish Arrow — background service worker
// Relays positions from tabs to the offscreen engine, and engine output back to the right tab.
// Also runs Scan mode: injects the scanner into any tab and takes the screenshots it reads.

const OFFSCREEN_URL = 'offscreen.html';
let creatingOffscreen = null;

// ---------------------------------------------------------------- update badge
// A small dot on the toolbar icon after an update, so "what's new" is noticeable instead of only
// found by chance on the GitHub Pages site. Clears itself the moment the popup is opened.
const CURRENT_VERSION = chrome.runtime.getManifest().version;
chrome.storage.local.get({ sfaLastSeenVersion: '' }, (l) => {
  if (l.sfaLastSeenVersion && l.sfaLastSeenVersion !== CURRENT_VERSION) {
    chrome.action.setBadgeText({ text: '•' });
    chrome.action.setBadgeBackgroundColor({ color: '#81b64c' });
  }
});
chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'update' || d.reason === 'install') {
    chrome.storage.local.get({ sfaLastSeenVersion: '' }, (l) => {
      if (l.sfaLastSeenVersion !== CURRENT_VERSION) {
        chrome.action.setBadgeText({ text: '•' });
        chrome.action.setBadgeBackgroundColor({ color: '#81b64c' });
      }
    });
  }
});

async function ensureOffscreen() {
  if (chrome.offscreen.hasDocument && (await chrome.offscreen.hasDocument())) return;
  if (creatingOffscreen) return creatingOffscreen;
  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WORKERS'],
      justification: 'Run the Stockfish WASM engine in Web Workers.'
    })
    .catch((err) => {
      // "Only a single offscreen document may be created" means it already exists.
      if (!String(err).includes('single offscreen')) throw err;
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  return creatingOffscreen;
}

// ---------------------------------------------------------------- Scan mode
const SCAN_FILES = ['lib/chess.js', 'lib/openings.js', 'lib/explain.js', 'lib/pieces.js', 'lib/vision.js', 'scan.js'];
async function startScan(tabId) {
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['scan.css'] }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, files: SCAN_FILES });
    ensureOffscreen().catch(() => {});
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}
chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd !== 'scan-board') return;
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (t) startScan(t.id);
});

// ---------------------------------------------------------------- Activate on any page
// chess.com and lichess.org get the real content script automatically (it's in the manifest).
// Everywhere else -- any other chess site, a tournament broadcast page, a club's own board --
// the popup's "Activate on this page" button injects the exact same files on demand, using the
// activeTab/scripting permissions rather than a standing match on every URL. The content script's
// own generic board reader then does the rest, the same as it would on an auto-matched site.
const CONTENT_FILES = ['lib/chess.js', 'lib/openings.js', 'lib/openings_full.js', 'lib/explain.js', 'lib/tactics.js', 'lib/vfx.js', 'lib/sfx.js', 'content.js'];
async function activateHere(tabId) {
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return; // meant for the offscreen page

  // From the popup: start Scan mode on a tab
  if (msg.type === 'scan-start') {
    startScan(msg.tabId).then(sendResponse);
    return true;
  }

  // From the popup: turn on the real (DOM-reading) overlay on a tab that wasn't auto-matched
  if (msg.type === 'activate-here') {
    activateHere(msg.tabId).then(sendResponse);
    return true;
  }

  // From the popup, the instant it opens: clear the "what's new" badge and remember this version
  if (msg.type === 'seen-version') {
    chrome.action.setBadgeText({ text: '' });
    chrome.storage.local.set({ sfaLastSeenVersion: CURRENT_VERSION });
    return;
  }

  // From the scanner: a screenshot of the visible part of its tab
  if (msg.type === 'scan-capture' && sender.tab) {
    if (!sender.tab.active) { sendResponse(null); return; }
    chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'jpeg', quality: 88 })
      .then((url) => sendResponse({ url }))
      .catch((e) => sendResponse({ error: String(e && e.message ? e.message : e) }));
    return true;
  }

  // From a content script: analyse this position
  if (msg.type === 'analyze' && sender.tab) {
    const tabId = sender.tab.id;
    ensureOffscreen().then(() => {
      chrome.runtime.sendMessage({ ...msg, target: 'offscreen', tabId }).catch(() => {});
    });
    return;
  }

  // The offscreen engine tells us which build it started
  if (msg.type === 'engine-name') {
    chrome.storage.local.set({ engineName: msg.name });
    return;
  }

  // Open the mistake-puzzles trainer
  if (msg.type === 'open-puzzles') {
    chrome.tabs.create({ url: chrome.runtime.getURL('puzzles.html') + (msg.game ? '?game=' + msg.game : '') + (msg.id ? '#' + msg.id : '') });
    return;
  }
  if (msg.type === 'open-stats') {
    chrome.tabs.create({ url: chrome.runtime.getURL('stats.html') + (msg.tab ? '#' + msg.tab : '') });
    return;
  }
  // endgame tablebase (7 pieces or fewer) from Lichess
  if (msg.type === 'tablebase') {
    fetch('https://tablebase.lichess.ovh/standard?fen=' + encodeURIComponent(msg.fen))
      .then((r) => (r.ok ? r.json() : null)).then((j) => sendResponse({ ok: !!j, data: j })).catch(() => sendResponse({ ok: false }));
    return true;
  }

  // opening explorer: win/draw/loss stats for this position from Lichess's public database
  if (msg.type === 'explorer') {
    const db = msg.db === 'masters' ? 'masters' : 'lichess';
    const params = new URLSearchParams({ fen: msg.fen, moves: '14', topGames: db === 'masters' ? '4' : '0' });
    if (db === 'lichess') { params.set('speeds', 'blitz,rapid,classical'); params.set('ratings', '1600,1800,2000,2200,2500'); }
    fetch(`https://explorer.lichess.ovh/${db}?${params}`)
      .then((r) => (r.ok ? r.json() : null)).then((j) => sendResponse({ ok: !!j, data: j })).catch(() => sendResponse({ ok: false }));
    return true;
  }

  // From a content script: stop thinking
  if (msg.type === 'stop') {
    chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' }).catch(() => {});
    return;
  }

  // From the offscreen engine: send results to the tab that asked
  if (typeof msg.type === 'string' && msg.type.startsWith('engine-') && typeof msg.tabId === 'number') {
    chrome.tabs.sendMessage(msg.tabId, msg).catch(() => {});
  }
});

// Start the engine early so the first position is analysed without a loading delay.
chrome.runtime.onStartup.addListener(() => ensureOffscreen().catch(() => {}));
chrome.runtime.onInstalled.addListener(() => ensureOffscreen().catch(() => {}));
