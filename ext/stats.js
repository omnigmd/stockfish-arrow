// Stockfish Arrow — Stats page: accuracy over time, move quality, openings, puzzles and your repertoire.
(() => {
  'use strict';
  const PIECES = globalThis.SFA_PIECES || {};
  const SKIN = globalThis.SFA_SKIN;
  const PIECE = (code) => (SKIN ? SKIN.piece(code) : PIECES[code] || '');
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const RC = { brilliant: '#26c2a3', great: '#749bbf', best: '#81b64c', excellent: '#96bc4b', good: '#96af8b', book: '#a88865', inaccuracy: '#f7c631', mistake: '#ffa459', miss: '#ff7769', blunder: '#fa412d' };
  const RL = { brilliant: 'Brilliant', great: 'Great', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', inaccuracy: 'Inaccuracy', mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder' };
  const ORDER = Object.keys(RC);
  const TAG_LABEL = { hangingPiece: 'Free piece', fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredCheck: 'Discovered check', discoveredAttack: 'Discovered attack' };
  const TAG_ICON = { hangingPiece: '🎁', fork: '🔱', pin: '📌', skewer: '🗡️', discoveredCheck: '💥', discoveredAttack: '👁️' };

  let games = [], puzzles = [], streak = {}, rep = {}, activity = {}, patterns = {}, range = 30, repSide = 'all', regretCount = 0;

  function load() {
    chrome.storage.local.get({ sfaGames: [], sfaPuzzles: [], sfaStreak: {}, sfaRep: {}, sfaActivity: {}, sfaMistakePatterns: {}, sfaRegretCount: 0, ccTheme: 'dark' }, (l) => {
      games = l.sfaGames || []; puzzles = l.sfaPuzzles || []; streak = l.sfaStreak || {}; rep = l.sfaRep || {}; activity = l.sfaActivity || {}; patterns = l.sfaMistakePatterns || {}; regretCount = l.sfaRegretCount || 0;
      document.documentElement.classList.toggle('light-mode', l.ccTheme === 'light');
      render();
    });
  }
  chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && (c.sfaGames || c.sfaRep || c.sfaPuzzles || c.sfaStreak || c.sfaActivity || c.sfaMistakePatterns || c.sfaRegretCount)) load(); });
  const dayStr = (d) => d.toISOString().slice(0, 10);

  const mine = (g) => (g.acc ? g.acc[g.side] : null);
  const theirs = (g) => (g.acc ? g.acc[g.side === 'w' ? 'b' : 'w'] : null);
  const avg = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const f1 = (x) => (x == null ? '–' : x.toFixed(1));
  function outcome(g) {
    if (g.result === '1/2-1/2') return 'd';
    if (g.result === '1-0') return g.side === 'w' ? 'w' : 'l';
    if (g.result === '0-1') return g.side === 'b' ? 'w' : 'l';
    return '';
  }

  // ---- achievement badges: lifetime milestones, computed from everything stored, not just the
  // date range currently shown above. Each `check` reads the live module-level state directly.
  const ACHIEVEMENTS = [
    { ic: '🎓', t: 'First Review', d: 'Review your first game', check: () => games.length >= 1 },
    { ic: '💯', t: 'Century Club', d: 'Review 100 games', check: () => games.length >= 100 },
    { ic: '💎', t: 'Sharp Eye', d: 'Find a brilliant move', check: () => games.some((g) => g.counts && g.counts[g.side] && g.counts[g.side].brilliant > 0) },
    { ic: '🏅', t: 'Flawless', d: 'Score 95+ accuracy in a game', check: () => games.some((g) => mine(g) != null && mine(g) >= 95) },
    { ic: '🧩', t: 'Puzzle Rookie', d: 'Solve 10 puzzles', check: () => puzzles.filter((p) => p.solved).length >= 10 },
    { ic: '🧠', t: 'Puzzle Master', d: 'Solve 100 puzzles', check: () => puzzles.filter((p) => p.solved).length >= 100 },
    { ic: '🔥', t: 'On Fire', d: 'Hit a 10-puzzle solve streak', check: () => (streak.best || 0) >= 10 },
    { ic: '📅', t: 'Creature of Habit', d: 'Keep a 7-day activity streak', check: () => (streak.day || 0) >= 7 },
    { ic: '🔱', t: 'Motif Hunter', d: 'Rack up 20 tracked tactical motifs', check: () => Object.values(patterns).reduce((a, b) => a + b, 0) >= 20 },
    { ic: '📖', t: 'Bookworm', d: 'Save 10 moves to your repertoire', check: () => Object.keys(rep).length >= 10 },
    { ic: '🧘', t: 'Ice in Your Veins', d: 'Review 20 games with zero regret moves', check: () => games.length >= 20 && regretCount === 0 },
  ];
  function achievementsHtml() {
    return ACHIEVEMENTS.map((a) => `<div class="ach${a.check() ? ' on' : ''}"><div class="ach-ic">${a.ic}</div><div class="ach-t">${esc(a.t)}</div><div class="ach-d">${esc(a.d)}</div></div>`).join('');
  }

  function render() {
    const list = range ? games.slice(0, range) : games;
    $('heroSub').textContent = games.length
      ? `${games.length} reviewed game${games.length === 1 ? '' : 's'}. Showing ${range && games.length > range ? 'the last ' + range : 'all of them'}.`
      : 'Every game you review with Stockfish Arrow is added here.';
    // ---- cards
    const accs = list.map(mine), a = avg(accs), best = accs.filter((x) => x != null).sort((x, y) => y - x)[0];
    const half = Math.floor(list.length / 2);
    const recent = avg(list.slice(0, half).map(mine)), older = avg(list.slice(half).map(mine));
    const delta = recent != null && older != null && half >= 2 ? recent - older : null;
    const solved = puzzles.filter((p) => p.solved).length;
    const wins = list.filter((g) => outcome(g) === 'w').length, losses = list.filter((g) => outcome(g) === 'l').length, draws = list.filter((g) => outcome(g) === 'd').length;
    const today = dayStr(new Date()), y = dayStr(new Date(Date.now() - 864e5));
    const dayLive = streak.lastDay === today || streak.lastDay === y ? (streak.day || 0) : 0;
    $('cards').innerHTML =
      card('🎯', 'Average accuracy', f1(a), delta == null ? 'Review more games to see a trend' : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)} vs before`, delta == null ? '' : delta >= 0 ? 'up' : 'down', ring(a)) +
      card('🏆', 'Best game', f1(best), best == null ? 'No games yet' : 'Highest accuracy', '') +
      card('♟', 'Games reviewed', String(list.length), list.length ? `${wins}W · ${draws}D · ${losses}L` : 'Open a game and press Review', '') +
      card('📅', 'Day streak', String(dayLive), dayLive ? `Solve a puzzle or review a game today to keep it` : `Solve a puzzle or review a game to start one`, dayLive > 0 ? 'hot' : '') +
      card('🔥', 'Puzzle streak', String(streak.cur || 0), `Best ${streak.best || 0} · ${solved}/${puzzles.length} solved`, (streak.cur || 0) > 0 ? 'hot' : '') +
      card('😬', 'Regret moves', String(regretCount), regretCount ? 'Times you hovered a bad square, then played it anyway' : 'None yet — nice discipline', regretCount ? 'down' : '');
    $('heat').innerHTML = heatmap();
    $('patterns').innerHTML = patternsHtml();
    $('timepressure').innerHTML = timePressureHtml();
    const achEarned = ACHIEVEMENTS.filter((a) => a.check()).length;
    $('achHint').textContent = `${achEarned}/${ACHIEVEMENTS.length} earned`;
    $('achievements').innerHTML = achievementsHtml();
    // ---- trend
    $('trend').innerHTML = trend(list.slice().reverse());
    // ---- move quality
    const tot = {};
    let n = 0;
    for (const g of list) { const c = (g.counts && g.counts[g.side]) || {}; for (const k in c) { tot[k] = (tot[k] || 0) + c[k]; n += c[k]; } }
    $('moveTotal').textContent = n ? `${n} moves` : '';
    $('quality').innerHTML = n ? ORDER.map((k) => {
      const v = tot[k] || 0, p = (v / n) * 100;
      return `<div class="q"><span class="q-n" style="color:${RC[k]}">${RL[k]}</span><div class="q-bar"><i style="width:${Math.max(p, v ? 1.5 : 0).toFixed(1)}%;background:${RC[k]}"></i></div><span class="q-v">${v}<small>${p.toFixed(0)}%</small></span></div>`;
    }).join('') : empty('Your move quality shows here after your first Game Review.');
    // ---- openings
    const ops = {};
    for (const g of list) { const k = g.opening || 'Unknown opening'; (ops[k] = ops[k] || []).push(g); }
    const rows = Object.entries(ops).sort((x, y) => y[1].length - x[1].length).slice(0, 10);
    $('openings').innerHTML = rows.length ? '<div class="op-h"><span>Opening</span><span>Games</span><span>Accuracy</span><span>Results</span></div>' + rows.map(([name, gs]) => {
      const ac = avg(gs.map(mine));
      const res = gs.map((g) => `<i class="r-${outcome(g) || 'u'}"></i>`).join('');
      return `<div class="op"><span class="op-name" title="${esc(name)}">${esc(name)}</span><span>${gs.length}</span><span><b class="acc-chip" style="--p:${ac || 0}">${f1(ac)}</b></span><span class="res">${res}</span></div>`;
    }).join('') : empty('Openings you play show up here.');
    // ---- recent games
    $('games').innerHTML = list.length ? list.slice(0, 12).map((g) => {
      const o = outcome(g), d = new Date(g.date);
      return `<a class="gm" href="${esc(g.url)}" target="_blank" rel="noopener"><span class="gm-res r-${o || 'u'}">${{ w: 'Win', l: 'Loss', d: 'Draw' }[o] || '–'}</span>` +
        `<span class="gm-t"><b>${esc(g.opening || 'Game')}</b><small>${d.toLocaleDateString()} · ${g.site === 'lichess' ? 'Lichess' : 'Chess.com'} · ${Math.ceil(g.plies / 2)} moves · as ${g.side === 'w' ? 'White' : 'Black'}</small></span>` +
        `<span class="gm-acc"><b>${f1(mine(g))}</b><small>${f1(theirs(g))}</small></span></a>`;
    }).join('') : empty('No reviewed games yet. Open a game on Chess.com or Lichess and press Start Review in the panel.');
    renderRep();
  }
  const empty = (t) => `<div class="empty">${esc(t)}</div>`;
  // the tactical motifs you most often miss when you blunder, mistake or miss a move — built from
  // every Game Review you've run, so it gets sharper the more you review
  function patternsHtml() {
    const entries = Object.entries(patterns).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return empty('Review a few games and your recurring tactical blind spots will show up here.');
    const total = entries.reduce((a, [, n]) => a + n, 0);
    return entries.slice(0, 6).map(([t, n]) => {
      const p = (n / total) * 100;
      return `<div class="q"><span class="q-n">${TAG_ICON[t] || ''} ${esc(TAG_LABEL[t] || t)}</span>` +
        `<div class="q-bar"><i style="width:${Math.max(p, 4).toFixed(1)}%;background:#f7c631"></i></div>` +
        `<span class="q-v">${n}<small>${p.toFixed(0)}%</small></span></div>`;
    }).join('');
  }
  // how much your clock running low actually costs you, in move quality -- built from every
  // reviewed game's per-move time log (your own moves only), bucketed by how much time you had
  // left when you made each move.
  const BAD_CLS = { mistake: 1, blunder: 1, miss: 1 };
  const TIME_TIERS = [
    { k: 'comfortable', label: 'Comfortable (60s+ left)', test: (left) => left >= 60 },
    { k: 'low', label: 'Low (20–60s left)', test: (left) => left >= 20 && left < 60 },
    { k: 'critical', label: 'Critical (under 20s)', test: (left) => left < 20 },
  ];
  function timePressureHtml() {
    const all = [];
    for (const g of games) if (g.timeEntries) all.push(...g.timeEntries);
    if (all.length < 10) return empty('Review a few more games (with the clock visible) and this will show how time pressure affects your move quality.');
    const buckets = TIME_TIERS.map((t) => ({ ...t, entries: all.filter((e) => t.test(e.left)) }));
    const comfortable = buckets[0].entries;
    const comfortableBadPct = comfortable.length ? (comfortable.filter((e) => BAD_CLS[e.cls]).length / comfortable.length) * 100 : null;
    const rows = buckets.map((b) => {
      if (!b.entries.length) return `<div class="q"><span class="q-n">${esc(b.label)}</span><span class="q-v"><small>No moves yet</small></span></div>`;
      const badN = b.entries.filter((e) => BAD_CLS[e.cls]).length;
      const badPct = (badN / b.entries.length) * 100;
      const color = badPct >= 25 ? '#fa412d' : badPct >= 12 ? '#ffa459' : '#81b64c';
      return `<div class="q"><span class="q-n">${esc(b.label)}</span>` +
        `<div class="q-bar"><i style="width:${Math.max(badPct, badN ? 2 : 0).toFixed(1)}%;background:${color}"></i></div>` +
        `<span class="q-v">${badN}/${b.entries.length}<small>${badPct.toFixed(0)}% mistake/blunder</small></span></div>`;
    }).join('');
    const crit = buckets[2];
    let callout = '';
    if (crit.entries.length >= 5 && comfortableBadPct != null) {
      const critBadPct = (crit.entries.filter((e) => BAD_CLS[e.cls]).length / crit.entries.length) * 100;
      if (comfortableBadPct > 0 && critBadPct > comfortableBadPct * 1.5) {
        callout = `<p class="hint" style="margin-top:8px">⏱️ You mistake or blunder about <b>${(critBadPct / comfortableBadPct).toFixed(1)}×</b> more often under 20 seconds than with time to spare — worth leaving more of a buffer.</p>`;
      }
    }
    return rows + callout;
  }
  // GitHub-style activity calendar: one column per week, one cell per day, shaded by how much
  // you did that day (puzzles solved + games reviewed) — counts every kind of practice, not just puzzles.
  function heatmap() {
    const WEEKS = 18, CELL = 13, GAP = 3;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const endDow = today.getDay(); // 0 = Sunday
    const start = new Date(today.getTime() - (WEEKS * 7 - 1 + endDow) * 864e5);
    const cells = [];
    let max = 1;
    for (let i = 0; i < WEEKS * 7 + endDow + 1; i++) {
      const d = new Date(start.getTime() + i * 864e5);
      if (d > today) break;
      const k = dayStr(d);
      const a = activity[k] || {};
      const n = (a.puzzles || 0) + (a.reviews || 0);
      max = Math.max(max, n);
      cells.push({ d, k, n });
    }
    const W = (WEEKS + 1) * (CELL + GAP), H = 7 * (CELL + GAP);
    const level = (n) => (n === 0 ? 0 : n >= max * 0.75 ? 4 : n >= max * 0.5 ? 3 : n >= max * 0.25 ? 2 : 1);
    let rects = '';
    for (const c of cells) {
      const dow = c.d.getDay();
      const week = Math.floor((c.d - start) / 864e5 / 7);
      const x = week * (CELL + GAP), yy = dow * (CELL + GAP);
      const lv = level(c.n);
      const title = `${c.n} ${c.n === 1 ? 'activity' : 'activities'} on ${c.d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
      rects += `<rect x="${x}" y="${yy}" width="${CELL}" height="${CELL}" rx="3" class="hm-lv${lv}"><title>${esc(title)}</title></rect>`;
    }
    let months = '', lastMonth = -1;
    for (const c of cells) {
      if (c.d.getDay() !== 0) continue;
      const m = c.d.getMonth();
      if (m === lastMonth) continue;
      lastMonth = m;
      const week = Math.floor((c.d - start) / 864e5 / 7);
      months += `<text x="${week * (CELL + GAP)}" y="-5" class="hm-m">${c.d.toLocaleDateString(undefined, { month: 'short' })}</text>`;
    }
    return `<svg viewBox="-2 -14 ${W + 4} ${H + 16}" class="hmsvg">${months}${rects}</svg>`;
  }
  function ring(p) {
    if (p == null) return '';
    const r = 26, c = 2 * Math.PI * r;
    return `<svg class="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" class="ring-bg"/><circle cx="32" cy="32" r="${r}" class="ring-fg" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - p / 100)).toFixed(1)}"/></svg>`;
  }
  function card(ic, label, value, sub, cls, extra) {
    return `<div class="card ${cls || ''}"><div class="card-top"><span class="card-ic">${ic}</span><span class="card-l">${esc(label)}</span></div><div class="card-v">${esc(value)}</div><div class="card-s">${esc(sub)}</div>${extra || ''}</div>`;
  }
  function trend(gs) {
    if (gs.length < 2) return empty(gs.length ? 'Review one more game to draw your accuracy graph.' : 'Your accuracy graph appears after two reviewed games.');
    const W = 560, H = 190, P = 28;
    const x = (i) => P + (i / (gs.length - 1)) * (W - P * 2), y = (v) => H - 20 - ((v || 0) / 100) * (H - 40);
    const path = (fn) => gs.map((g, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(fn(g)).toFixed(1)).join(' ');
    const me = path(mine), op = path(theirs);
    const area = me + ` L${x(gs.length - 1).toFixed(1)},${H - 20} L${x(0).toFixed(1)},${H - 20} Z`;
    let grid = '';
    for (const v of [25, 50, 75, 100]) grid += `<line x1="${P}" x2="${W - P}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${P - 6}" y="${y(v) + 4}" class="gt">${v}</text>`;
    const dots = gs.map((g, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(mine(g)).toFixed(1)}" r="4" class="dot r-${outcome(g) || 'u'}"><title>${esc(g.opening || 'Game')}: ${f1(mine(g))}</title></circle>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="tsvg"><defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#81b64c" stop-opacity=".45"/><stop offset="1" stop-color="#81b64c" stop-opacity="0"/></linearGradient></defs>${grid}` +
      `<path d="${area}" fill="url(#ga)"/><path d="${op}" class="ln-op"/><path d="${me}" class="ln-me"/>${dots}</svg>`;
  }

  // ---- repertoire
  function miniBoard(key) {
    const rows = key.split(' ')[0].split('/');
    let h = '';
    for (let r = 0; r < 8; r++) {
      let f = 0;
      for (const ch of rows[r] || '') {
        if (/\d/.test(ch)) { f += +ch; continue; }
        const c = ch === ch.toUpperCase() ? 'w' : 'b';
        h += `<image href="${PIECE(c + ch.toLowerCase())}" x="${f * 10}" y="${r * 10}" width="10" height="10"/>`;
        f++;
      }
    }
    let sq = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if ((r + f) % 2) sq += `<rect x="${f * 10}" y="${r * 10}" width="10" height="10"/>`;
    const col = SKIN ? SKIN.colors() : { light: '#ebecd0', dark: '#739552' }, bimg = SKIN ? SKIN.board() : '';
    const base = bimg ? `<image href="${esc(bimg)}" width="80" height="80" preserveAspectRatio="none"/>` : `<rect width="80" height="80" fill="${esc(col.light)}"/><g fill="${esc(col.dark)}">${sq}</g>`;
    return `<svg viewBox="0 0 80 80" class="mini">${base}${h}</svg>`;
  }
  function renderRep() {
    const ents = Object.entries(rep).filter(([, e]) => e && e.m && e.m.length && (repSide === 'all' || e.c === repSide));
    $('rep').innerHTML = ents.length ? ents.map(([k, e]) => `<div class="re"><div class="re-b">${miniBoard(k)}</div><div class="re-t"><b>${esc(e.name || 'Position')}</b><small>${e.c === 'w' ? 'White' : 'Black'} to move</small>` +
      `<div class="re-m">${e.m.map((m) => `<span class="chip">${esc(m)}<button type="button" data-k="${esc(k)}" data-m="${esc(m)}" title="Remove">✕</button></span>`).join('')}</div></div></div>`).join('')
      : empty('Nothing saved yet. In the panel on Chess.com or Lichess, press "＋ Add … to my repertoire" to save the move for that position.');
  }
  $('rep').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    const k = b.dataset.k, e2 = rep[k];
    if (!e2) return;
    e2.m = e2.m.filter((m) => m !== b.dataset.m);
    if (!e2.m.length) delete rep[k];
    chrome.storage.local.set({ sfaRep: rep });
  });

  // ---- controls
  function seg(id, fn) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      for (const x of $(id).children) x.classList.toggle('on', x === b);
      fn(b.dataset.v);
    });
  }
  seg('range', (v) => { range = +v; render(); });
  seg('repSide', (v) => { repSide = v; renderRep(); });
  // redraw the mini boards when your Chess.com board or pieces change
  if (SKIN) SKIN.onChange(() => { try { if (rep) renderRep(); } catch (_) {} });
  $('clear').addEventListener('click', () => { if (confirm('Clear your reviewed-game history? Puzzles and your repertoire are kept.')) chrome.storage.local.set({ sfaGames: [] }); });

  // ---------------------------------------------------------------- export / import everything
  // A full backup: every setting (sync) plus every bit of stats/history (local) in one JSON file,
  // so it can be moved to another computer or restored after a reinstall.
  function pad2(n) { return String(n).padStart(2, '0'); }
  $('exportData').addEventListener('click', () => {
    chrome.storage.sync.get(null, (syncAll) => {
      chrome.storage.local.get(null, (localAll) => {
        const payload = { kind: 'stockfish-arrow-backup', version: 1, exportedAt: Date.now(), sync: syncAll, local: localAll };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const d = new Date();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `stockfish-arrow-backup-${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      });
    });
  });
  $('importData').addEventListener('click', () => $('importDataFile').click());
  $('importDataFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let payload;
      try { payload = JSON.parse(reader.result); } catch (_) { alert("That file isn't valid JSON."); return; }
      if (!payload || payload.kind !== 'stockfish-arrow-backup') { alert("That doesn't look like a Stockfish Arrow backup file."); return; }
      if (!confirm('Import this backup? Your current settings, games, puzzles and repertoire will be overwritten with what\u2019s in the file.')) return;
      const tasks = [];
      if (payload.sync && typeof payload.sync === 'object') tasks.push(new Promise((res) => chrome.storage.sync.set(payload.sync, res)));
      if (payload.local && typeof payload.local === 'object') tasks.push(new Promise((res) => chrome.storage.local.set(payload.local, res)));
      Promise.all(tasks).then(() => { alert('Backup imported. Reloading\u2026'); location.reload(); });
    };
    reader.readAsText(file);
  });

  // ---------------------------------------------------------------- PGN batch import
  // Adds games you played elsewhere (or imported from a site export) into your history for
  // stats/openings/opponent-scouting purposes. Unlike a live Game Review, there's no engine pass
  // over these, so they carry no accuracy or move-quality data -- only what a PGN itself holds
  // (players, result, moves, and whatever opening that reaches is already in our book).
  const OPENINGS_DB = globalThis.SFA_OPENINGS || {};
  const bookKeyImp = (fen) => fen.split(' ').slice(0, 3).join(' ');
  $('openImport').addEventListener('click', () => { $('importMsg').textContent = ''; $('importModal').hidden = false; });
  $('importCancel').addEventListener('click', () => { $('importModal').hidden = true; });
  function splitPgns(text) {
    const trimmed = text.trim();
    if (!trimmed) return [];
    if (!/\[Event /.test(trimmed)) return [trimmed]; // a single header-less game
    return trimmed.split(/\n\s*\n(?=\[Event )/g).map((s) => s.trim()).filter(Boolean);
  }
  $('importGo').addEventListener('click', () => {
    const chunks = splitPgns($('importText').value);
    if (!chunks.length) { $('importMsg').textContent = 'Paste at least one game first.'; return; }
    const myName = $('importUser').value.trim().toLowerCase();
    let okCount = 0, failCount = 0;
    const imported = [];
    for (const chunk of chunks) {
      try {
        const g = new Chess();
        g.loadPgn(chunk, { strict: false });
        const headers = g.getHeaders();
        const moves = g.history();
        if (!moves.length) { failCount++; continue; }
        const white = headers.White || '', black = headers.Black || '';
        let side = 'w';
        if (myName) { if (black.toLowerCase() === myName) side = 'b'; else if (white.toLowerCase() === myName) side = 'w'; }
        const opponent = (side === 'w' ? black : white) || null;
        let result = headers.Result || '*';
        if (!['1-0', '0-1', '1/2-1/2'].includes(result)) result = '*';
        // replay the moves ourselves to find the deepest known opening, same as a live review does
        const replay = new Chess();
        let opening = '';
        for (const san of moves) {
          try { replay.move(san, { strict: false }); } catch (_) { break; }
          const hit = OPENINGS_DB[bookKeyImp(replay.fen())];
          if (hit) opening = hit[1];
        }
        let date = Date.now();
        const dstr = headers.UTCDate || headers.Date;
        if (dstr && /^\d{4}/.test(dstr)) { const d = new Date(dstr.replace(/\./g, '-')); if (!isNaN(d)) date = d.getTime(); }
        const idSrc = white + '|' + black + '|' + (headers.Date || '') + '|' + moves.join(' ');
        const id = 'imp' + idSrc.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
        imported.push({ id, date, site: 'import', url: '', side, acc: null, counts: {}, opening, plies: moves.length, result, opponent });
        okCount++;
      } catch (_) { failCount++; }
    }
    if (imported.length) {
      chrome.storage.local.get({ sfaGames: [] }, (l) => {
        const ids = new Set(imported.map((g) => g.id));
        const list = [...imported, ...(l.sfaGames || []).filter((x) => !ids.has(x.id))]
          .sort((a, b) => b.date - a.date).slice(0, 500);
        chrome.storage.local.set({ sfaGames: list });
      });
    }
    $('importMsg').textContent = `Imported ${okCount} game${okCount === 1 ? '' : 's'}.` + (failCount ? ` Couldn't parse ${failCount}.` : '');
    if (okCount) $('importText').value = '';
  });
  function showTab() {
    const t = location.hash === '#repertoire' ? 'repertoire' : 'overview';
    for (const a of document.querySelectorAll('nav a[data-tab]')) a.classList.toggle('on', a.dataset.tab === t);
    for (const s of document.querySelectorAll('.tab')) s.classList.toggle('on', s.id === 't-' + t);
  }
  window.addEventListener('hashchange', showTab);
  showTab();
  load();
})();
