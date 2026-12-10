// Stockfish Arrow — offscreen document that hosts the Stockfish worker.

// The full-strength engine (engine/sf-full.js + sf-full.wasm) is used when it was included in the
// download; otherwise the small Stockfish 19 Lite build.
let engine = null;
let threads = 1;
const queued = [];
const engineProxy = { postMessage: (c) => (engine ? engine.postMessage(c) : queued.push(c)) };
function boot(full) {
  if (engine) { try { engine.terminate(); } catch (_) {} }
  threads = full ? Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, 16)) : 1;
  engine = new Worker(full ? 'engine/sf-full.js' : 'engine/stockfish.js');
  engine.onmessage = onEngine;
  // offscreen pages can't use chrome.storage: the background saves the name for the panel
  try { chrome.runtime.sendMessage({ type: 'engine-name', name: full ? 'Stockfish 19' + (threads > 1 ? ` · ${threads} threads` : '') : 'Stockfish 19 Lite' }).catch(() => {}); } catch (_) {}
  // if the big engine can't start, fall back to Lite so you still get moves
  engine.onerror = () => { if (full) { const p = pending || current; ready = false; searching = false; current = null; pending = p; boot(false); engine.postMessage('uci'); } };
}
(async () => {
  let full = false;
  if (self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined') {
    try { full = (await fetch(chrome.runtime.getURL('engine/sf-full.wasm'), { method: 'HEAD' })).ok; } catch (_) { full = false; }
  }
  boot(full);
  for (const c of queued.splice(0)) engine.postMessage(c);
})();

let ready = false;
let searching = false;
let current = null; // { tabId, reqId, fen, depth, multipv }
let pending = null; // newest request waiting for the current search to stop
let currentMultiPV = 1;

function send(cmd) {
  engineProxy.postMessage(cmd);
}

function startSearch(req) {
  current = req;
  searching = true;
  if (req.multipv !== currentMultiPV) {
    send('setoption name MultiPV value ' + req.multipv);
    currentMultiPV = req.multipv;
  }
  send('position fen ' + req.fen);
  // searchmoves limits the search to some moves (used for the hover preview of one piece's moves)
  send('go depth ' + req.depth + (req.searchmoves && req.searchmoves.length ? ' searchmoves ' + req.searchmoves.join(' ') : ''));
}

function request(req) {
  if (!ready) {
    pending = req;
    return;
  }
  if (searching) {
    pending = req; // replace whatever was waiting
    send('stop'); // the engine will answer with a bestmove for the old search, then we start this one
  } else {
    startSearch(req);
  }
}

function parseInfo(line) {
  // info depth 18 seldepth 24 multipv 1 score cp 34 nodes ... pv e2e4 e7e5 ...
  const t = line.split(' ');
  const out = { depth: 0, multipv: 1, cp: null, mate: null, pv: [] };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'depth') out.depth = +t[++i];
    else if (k === 'multipv') out.multipv = +t[++i];
    else if (k === 'score') {
      const kind = t[++i];
      const val = +t[++i];
      if (kind === 'cp') out.cp = val;
      else if (kind === 'mate') out.mate = val;
    } else if (k === 'pv') {
      out.pv = t.slice(i + 1);
      break;
    }
  }
  return out;
}

function onEngine(e) {
  const line = typeof e.data === 'string' ? e.data : String(e.data);

  if (line === 'uciok') {
    send('setoption name Hash value ' + (threads > 1 ? 64 : 32));
    if (threads > 1) send('setoption name Threads value ' + threads);
    send('isready');
    return;
  }
  if (line === 'readyok') {
    if (!ready) {
      ready = true;
      if (pending) {
        const p = pending;
        pending = null;
        startSearch(p);
      }
    }
    return;
  }

  if (line.startsWith('info') && line.includes(' pv ') && current && !pending) {
    const info = parseInfo(line);
    if (!info.pv.length) return;
    chrome.runtime.sendMessage({
      type: 'engine-info',
      tabId: current.tabId,
      reqId: current.reqId,
      job: current.job || 0,
      fen: current.fen,
      ...info
    });
    return;
  }

  if (line.startsWith('bestmove')) {
    const finished = current;
    searching = false;
    current = null;

    if (pending) {
      const p = pending;
      pending = null;
      startSearch(p);
      return; // the finished search was cancelled, ignore its result
    }
    if (finished) {
      const best = line.split(' ')[1];
      chrome.runtime.sendMessage({
        type: 'engine-best',
        tabId: finished.tabId,
        reqId: finished.reqId,
        job: finished.job || 0,
        fen: finished.fen,
        best
      });
    }
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.target !== 'offscreen') return;
  if (msg.type === 'analyze') {
    request({
      tabId: msg.tabId,
      reqId: msg.reqId,
      fen: msg.fen,
      depth: Math.max(1, Math.min(30, msg.depth | 0 || 16)),
      // extra jobs (game review, hover preview) may ask for many lines at once
      multipv: Math.max(1, Math.min(msg.job ? 40 : 3, msg.multipv | 0 || 1)),
      job: msg.job || 0,
      searchmoves: Array.isArray(msg.searchmoves) ? msg.searchmoves.filter((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) : null
    });
  } else if (msg.type === 'stop') {
    pending = null;
    if (searching) send('stop');
  }
});

send('uci');
