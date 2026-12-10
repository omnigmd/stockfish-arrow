// Stockfish Arrow v2 — offscreen document that hosts the Stockfish worker.
//
// Engines:
//   full  = Stockfish 19 full NNUE, multithreaded (needs cross-origin isolation, which the manifest enables)
//   lite  = Stockfish 19 lite NNUE, single-threaded (small and fast to load; used as a fallback)
//
// Every analysis request runs the main search. If the request asks for it, a short "threat" search follows:
// the same position with the other side to move, which shows what the opponent is threatening.

const ENGINES = {
  full: { url: 'engine/sf-full.js', label: 'Stockfish 19 NNUE' },
  lite: { url: 'engine/sf-lite.js', label: 'Stockfish 19 Lite' }
};

let worker = null;
let engineKey = null;
let engineLabel = '';
let threads = 1;
let ready = false;

let phase = 'idle'; // 'idle' | 'main' | 'threat'
let current = null; // the request being searched
let pending = null; // newest request, waiting for the current search to stop
let multipvSet = 0;
let hashSet = 0;

function send(cmd) {
  if (worker) worker.postMessage(cmd);
}

function pickEngine(pref) {
  if (pref === 'full' && self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined') return 'full';
  return 'lite';
}

function bootEngine(key) {
  if (worker) {
    try { worker.terminate(); } catch (_) {}
  }
  worker = null;
  ready = false;
  phase = 'idle';
  current = null;
  multipvSet = 0;
  hashSet = 0;
  engineKey = key;

  const cores = navigator.hardwareConcurrency || 4;
  threads = key === 'full' ? Math.max(1, Math.min(cores - 1, 16)) : 1;
  engineLabel = ENGINES[key].label + (threads > 1 ? ` · ${threads} threads` : '');

  try {
    worker = new Worker(ENGINES[key].url);
  } catch (err) {
    if (key !== 'lite') return bootEngine('lite');
    throw err;
  }
  worker.onmessage = onEngineLine;
  worker.onerror = () => {
    // If the big engine fails to start, fall back to the lite one so the user still gets moves.
    if (engineKey === 'full') {
      const p = pending || current;
      bootEngine('lite');
      if (p) pending = p;
    }
  };
  send('uci');
}

function startSearch(req, kind) {
  current = req;
  phase = kind;

  const hash = req.hash || 64;
  if (hash !== hashSet) {
    send('setoption name Hash value ' + hash);
    hashSet = hash;
  }
  const mpv = kind === 'threat' ? 1 : req.multipv;
  if (mpv !== multipvSet) {
    send('setoption name MultiPV value ' + mpv);
    multipvSet = mpv;
  }

  if (kind === 'threat') {
    send('position fen ' + req.threatFen);
    send('go depth ' + Math.min(14, req.depth || 14));
    return;
  }
  send('position fen ' + req.fen);
  if (req.mode === 'time') send('go movetime ' + Math.round(req.seconds * 1000));
  else send('go depth ' + req.depth);
}

function request(req) {
  const wanted = pickEngine(req.engine);
  if (wanted !== engineKey) {
    pending = req;
    bootEngine(wanted);
    return;
  }
  if (!ready) {
    pending = req;
    return;
  }
  if (phase !== 'idle') {
    pending = req; // replace whatever was waiting
    send('stop'); // the engine answers with a bestmove for the old search; then we start this one
  } else {
    startSearch(req, 'main');
  }
}

function parseInfo(line) {
  // info depth 18 seldepth 24 multipv 1 score cp 34 nodes 123 nps 456 ... pv e2e4 e7e5 ...
  const t = line.split(' ');
  const out = { depth: 0, multipv: 1, cp: null, mate: null, nps: 0, nodes: 0, pv: [] };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'depth') out.depth = +t[++i];
    else if (k === 'multipv') out.multipv = +t[++i];
    else if (k === 'nps') out.nps = +t[++i];
    else if (k === 'nodes') out.nodes = +t[++i];
    else if (k === 'score') {
      const kind = t[++i];
      const val = +t[++i];
      if (kind === 'cp') out.cp = val;
      else if (kind === 'mate') out.mate = val;
      if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') out.bound = t[++i];
    } else if (k === 'pv') {
      out.pv = t.slice(i + 1);
      break;
    }
  }
  return out;
}

function post(type, extra) {
  if (!current) return;
  chrome.runtime.sendMessage({
    type,
    tabId: current.tabId,
    reqId: current.reqId,
    fen: current.fen,
    engine: engineLabel,
    ...extra
  }).catch(() => {});
}

function onEngineLine(e) {
  const line = typeof e.data === 'string' ? e.data : String(e.data);

  if (line === 'uciok') {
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
        startSearch(p, 'main');
      }
    }
    return;
  }

  if (line.startsWith('info') && line.includes(' pv ') && current && !pending) {
    const info = parseInfo(line);
    if (!info.pv.length || info.bound) return;
    post(phase === 'threat' ? 'engine-threat' : 'engine-info', info);
    return;
  }

  if (line.startsWith('bestmove')) {
    const finished = current;
    const finishedPhase = phase;
    phase = 'idle';

    if (pending) {
      const p = pending;
      pending = null;
      current = null;
      request(p); // the finished search was cancelled; ignore its result
      return;
    }
    if (!finished) return;

    if (finishedPhase === 'main') {
      post('engine-done', { best: line.split(' ')[1] });
      if (finished.threatFen) {
        startSearch(finished, 'threat');
        return;
      }
    }
    current = null;
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.target !== 'offscreen') return;
  if (msg.type === 'analyze') {
    request({
      tabId: msg.tabId,
      reqId: msg.reqId,
      fen: msg.fen,
      threatFen: msg.threatFen || null,
      engine: msg.engine || 'full',
      mode: msg.mode === 'time' ? 'time' : 'depth',
      depth: Math.max(1, Math.min(40, msg.depth | 0 || 18)),
      seconds: Math.max(0.2, Math.min(30, +msg.seconds || 2)),
      multipv: Math.max(1, Math.min(5, msg.multipv | 0 || 1)),
      hash: Math.max(16, Math.min(512, msg.hash | 0 || 64))
    });
  } else if (msg.type === 'stop') {
    pending = null;
    if (phase !== 'idle') send('stop');
  }
});

bootEngine(pickEngine('full'));
