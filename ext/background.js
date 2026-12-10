// Stockfish Arrow v2 — background service worker
// Relays positions from tabs to the offscreen engine, and engine output back to the right tab.

const OFFSCREEN_URL = 'offscreen.html';
let creatingOffscreen = null;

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

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.target === 'offscreen') return; // meant for the offscreen page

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
    chrome.tabs.create({ url: chrome.runtime.getURL('puzzles.html') + (msg.id ? '#' + msg.id : '') });
    return;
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
