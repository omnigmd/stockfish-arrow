/* Stockfish Arrow — VFX engine (v7.4)
   A GPU-friendly 2D particle system drawn on one canvas laid over the board.
   Everything is placed in board units: 0..800 on both axes, like the arrow layer.
   Glows use additive blending and pre-rendered glow sprites, so hundreds of particles stay smooth.

   SFA_VFX.attach(boardEl)              put the canvas on this board
   SFA_VFX.capture(x, y, side, opts)    impact: flash, shockwave, sparks, shards, smoke, embers, shake
   SFA_VFX.check(x, y)                  red pulse + heat ring around the king
   SFA_VFX.castle(x1, y1, x2, y2)       two dust slams
   SFA_VFX.promote(x, y)                gold pillar of light + rising sparkles
   SFA_VFX.mate(x, y)                   the finale: slow vignette, god rays, shockwaves, fireworks, confetti
   SFA_VFX.brilliant(x, y)              teal starburst
   SFA_VFX.land(x, y)                   a tiny dust ring for normal moves
   SFA_VFX.clear()                      stop everything                                            */
(() => {
  if (globalThis.SFA_VFX) return;
  const U = 800;
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------ sprites (pre-rendered glows)
  const spriteCache = new Map();
  function glowSprite(color, size = 64, hard = 0.15) {
    const key = color + size + hard;
    let c = spriteCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(hard, color);
    gr.addColorStop(0.45, color.replace(/[\d.]+\)$/, '0.35)'));
    gr.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    spriteCache.set(key, c);
    return c;
  }
  function smokeSprite(dark) {
    const key = dark ? 'smoke-d' : 'smoke';
    let c = spriteCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    // a soft, lumpy puff: several overlapping blobs
    for (let i = 0; i < 9; i++) {
      const x = 48 + rnd(-16, 16), y = 48 + rnd(-16, 16), r = rnd(18, 34);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const c0 = dark ? '30,28,26' : '255,255,255';
      gr.addColorStop(0, `rgba(${c0},${dark ? 0.32 : 0.22})`);
      gr.addColorStop(1, `rgba(${c0},0)`);
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    spriteCache.set(key, c);
    return c;
  }
  const rgba = (hex, a = 1) => {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  // ------------------------------------------------------------ engine state
  let canvas = null, ctx = null, host = null, dpr = 1, px = 1;
  let parts = [], fx = [], raf = 0, last = 0, timeScale = 1, slowUntil = 0;
  let shakeAmp = 0, shakeT = 0;
  let punchAmt = 0, punchT = 0, punchDur = 0.001;
  // HDR bloom: the frame is copied down to TWO smaller canvases at different scales and blurs,
  // then both are added back on top — a tight hot-core halo plus a big soft glow underneath it,
  // the way a real camera bloom looks, instead of one single uniform blur radius
  let bloom = null, bctx = null, bloom2 = null, bctx2 = null;
  function bloomPass(W, H) {
    if (!bloom) { bloom = document.createElement('canvas'); bctx = bloom.getContext('2d'); }
    if (!bloom2) { bloom2 = document.createElement('canvas'); bctx2 = bloom2.getContext('2d'); }
    const bw = Math.max(1, W >> 2), bh = Math.max(1, H >> 2);
    const bw2 = Math.max(1, W >> 4), bh2 = Math.max(1, H >> 4);
    if (bloom.width !== bw || bloom.height !== bh) { bloom.width = bw; bloom.height = bh; }
    if (bloom2.width !== bw2 || bloom2.height !== bh2) { bloom2.width = bw2; bloom2.height = bh2; }
    bctx.globalCompositeOperation = 'copy';
    bctx.filter = 'blur(3px)';
    bctx.drawImage(canvas, 0, 0, bw, bh);
    bctx.filter = 'none';
    bctx2.globalCompositeOperation = 'copy';
    bctx2.filter = 'blur(2px)';
    bctx2.drawImage(canvas, 0, 0, bw2, bh2);
    bctx2.filter = 'none';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingQuality = 'high';
    // wide, soft under-glow first…
    ctx.globalAlpha = 0.4;
    ctx.drawImage(bloom2, 0, 0, W, H);
    // …then the tighter, brighter core on top
    ctx.globalAlpha = 0.45;
    ctx.drawImage(bloom, 0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  function attach(boardEl) {
    if (!boardEl) return false;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'sfa-vfx';
      ctx = canvas.getContext('2d');
    }
    if (canvas.parentNode !== boardEl) {
      host = boardEl;
      try { boardEl.appendChild(canvas); } catch (_) { return false; }
    } else if (boardEl.lastElementChild !== canvas) {
      try { boardEl.appendChild(canvas); } catch (_) {}
    }
    return true;
  }
  function fit() {
    if (!canvas || !host) return false;
    const r = host.getBoundingClientRect();
    if (r.width < 40) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    // the canvas reaches past the board on every side, so particles can fly off the edge
    const pad = r.width * 0.25;
    const w = Math.round((r.width + pad * 2) * dpr), h = Math.round((r.height + pad * 2) * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    canvas.style.left = canvas.style.top = -pad + 'px';
    canvas.style.width = r.width + pad * 2 + 'px';
    canvas.style.height = r.height + pad * 2 + 'px';
    px = (r.width / U) * dpr; // canvas pixels per board unit
    canvas._pad = pad * dpr;
    return true;
  }

  function start() {
    if (raf) return;
    if (!fit()) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function clear() {
    parts = []; fx = [];
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (host) host.style.removeProperty('translate');
  }

  // ------------------------------------------------------------ main loop
  function tick(now) {
    raf = 0;
    let dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    if (now < slowUntil) dt *= timeScale; // brief slow motion on checkmate
    fit();
    const W = canvas.width, H = canvas.height, P = canvas._pad;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(px, 0, 0, px, P, P); // board units from here on

    // full-screen style effects (vignette, rays, flashes) draw first, under the particles
    fx = fx.filter((e) => (e.t += dt) < e.life);
    fx.sort((a, b) => (a.z || 0) - (b.z || 0));
    for (const e of fx) {
      if (e.clip) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, U, U); ctx.clip(); e.draw(e, e.t / e.life); ctx.restore(); }
      else e.draw(e, e.t / e.life);
    }

    // particles
    const next = [], cur = parts;
    parts = []; // anything spawned while drawing (rocket tails, bursts) lands here
    for (const p of cur) {
      p.t += dt;
      if (p.delay > 0) { p.delay -= dt; next.push(p); continue; }
      if (p.t > p.life) { if (p.onDie) p.onDie(p); continue; }
      if (p.step) p.step(p, p.t / p.life); // custom motion (e.g. following a path) instead of free physics
      else {
        p.vx *= Math.pow(p.drag, dt * 60);
        p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      p.rot += p.vr * dt;
      if (p.trail) { p.trail.push(p.x, p.y); if (p.trail.length > p.trailLen * 2) p.trail.splice(0, 2); }
      DRAW[p.kind](p, p.t / p.life);
      next.push(p);
    }
    parts = next.concat(parts);

    if (!reduced() && (parts.length || fx.length)) bloomPass(W, H);
    ctx.globalCompositeOperation = 'source-over';

    // screen shake: move the whole board a few pixels, decaying fast
    if (shakeAmp > 0.05 && host) {
      shakeT += dt;
      shakeAmp *= Math.pow(0.0009, dt);
      const s = shakeAmp;
      host.style.translate = `${(Math.sin(shakeT * 91) * s).toFixed(2)}px ${(Math.cos(shakeT * 73) * s).toFixed(2)}px`;
    } else if (host && host.style.translate) { host.style.removeProperty('translate'); shakeAmp = 0; }

    // camera punch: a quick zoom-in-then-settle on big moments. `translate` and `scale` are
    // independent CSS properties, so this layers cleanly on top of the shake above.
    if (punchAmt > 0.001 && host) {
      punchT += dt;
      const k = Math.min(1, punchT / punchDur);
      const ease = k < 0.3 ? k / 0.3 : (1 - k) / 0.7; // snap in fast, settle back out slower
      host.style.scale = String(1 + punchAmt * ease);
      if (k >= 1) { punchAmt = 0; host.style.removeProperty('scale'); }
    }

    if (parts.length || fx.length || shakeAmp > 0.05 || punchAmt > 0.001) raf = requestAnimationFrame(tick);
    else ctx.clearRect(-1e4, -1e4, 2e4, 2e4);
  }

  // ------------------------------------------------------------ particle kinds
  const DRAW = {
    // a hot streak: white core fading to its colour, drawn as a stretched line along its velocity
    spark(p, k) {
      const a = (1 - k) * p.a;
      const sp = Math.hypot(p.vx, p.vy);
      const len = Math.min(sp * 0.035 + 2, 40) * (1 - k * 0.5);
      const nx = p.vx / (sp || 1), ny = p.vy / (sp || 1);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(p.c, a);
      ctx.lineWidth = p.w * (1 - k * 0.6);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x - nx * len, p.y - ny * len);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.globalAlpha = a * 0.9;
      const s = p.w * 6;
      ctx.drawImage(glowSprite(rgba(p.c, 1)), p.x - s / 2, p.y - s / 2, s, s);
      ctx.globalAlpha = 1;
    },
    // glowing dot with a fading comet trail (fireworks, embers)
    ember(p, k) {
      const a = (1 - k * k) * p.a * (p.flicker ? 0.65 + 0.35 * Math.sin(p.t * 40 + p.seed) : 1);
      ctx.globalCompositeOperation = 'lighter';
      if (p.trail && p.trail.length > 4) {
        const tr = p.trail;
        for (let i = 2; i < tr.length; i += 2) {
          const f = i / tr.length;
          ctx.strokeStyle = rgba(p.c, a * f * 0.55);
          ctx.lineWidth = p.r * f * 1.2;
          ctx.beginPath(); ctx.moveTo(tr[i - 2], tr[i - 1]); ctx.lineTo(tr[i], tr[i + 1]); ctx.stroke();
        }
      }
      ctx.globalAlpha = a;
      const s = p.r * 7;
      ctx.drawImage(glowSprite(rgba(p.c, 1)), p.x - s / 2, p.y - s / 2, s, s);
      ctx.globalAlpha = 1;
    },
    // a lit, tumbling fragment of the captured piece: a small polygon with a highlight edge
    shard(p, k) {
      const a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.cos(p.t * p.spin)); // 3D tumble
      ctx.globalAlpha = a;
      ctx.beginPath();
      p.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = p.c;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = p.edge;
      ctx.stroke();
      // specular glint
      const gl = 0.5 + 0.5 * Math.sin(p.t * p.spin * 2);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(255,255,255,${0.35 * gl * a})`;
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 1;
    },
    // soft smoke puff that grows and drifts
    smoke(p, k) {
      const a = Math.sin(Math.min(k * 1.3, 1) * Math.PI) * p.a;
      const s = p.r * (1 + k * 1.8);
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = a;
      ctx.drawImage(smokeSprite(p.tint === 'dark'), -s, -s, s * 2, s * 2);
      ctx.restore();
      ctx.globalAlpha = 1;
    },
    // confetti with a real 3D flip and a soft shadow
    confetti(p, k) {
      const a = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
      p.vx += Math.sin(p.t * 3 + p.seed) * 14 * (1 / 60);
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      const flip = Math.cos(p.t * p.spin + p.seed);
      ctx.scale(1, flip);
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.fillRect(-p.w / 2 + 1.5, -p.h / 2 + 2, p.w, p.h);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      // light catches the face as it turns
      ctx.fillStyle = `rgba(255,255,255,${Math.max(0, flip) * 0.45})`;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
      ctx.globalAlpha = 1;
    },
    // a firework rocket: rises with a sparkling tail, then bursts
    rocket(p, k) { DRAW.ember(p, Math.min(k, 0.3)); if (Math.random() < 0.7) addSpark(p.x, p.y, rnd(0, TAU), rnd(20, 70), '#ffd27a', { life: rnd(0.25, 0.5), w: 1.4, g: 260 }); },
    // a star twinkle (cross flare)
    star(p, k) {
      const a = Math.sin(k * Math.PI) * p.a;
      const s = p.r * (0.6 + Math.sin(k * Math.PI) * 0.8);
      ctx.globalCompositeOperation = 'lighter';
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = a;
      ctx.fillStyle = rgba(p.c, 1);
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        ctx.ellipse(0, 0, s * 2.6, s * 0.22, i * Math.PI / 2, 0, TAU);
        ctx.fill();
      }
      ctx.drawImage(glowSprite(rgba(p.c, 1)), -s * 1.5, -s * 1.5, s * 3, s * 3);
      ctx.restore();
      ctx.globalAlpha = 1;
    },
  };

  function addPart(o) {
    const p = Object.assign({ x: 0, y: 0, vx: 0, vy: 0, g: 0, drag: 1, t: 0, life: 1, rot: 0, vr: 0, a: 1, delay: 0, seed: Math.random() * 10 }, o);
    parts.push(p);
    if (parts.length > 1400) parts.splice(0, parts.length - 1400);
    return p;
  }
  function addSpark(x, y, ang, sp, c, o = {}) {
    return addPart(Object.assign({ kind: 'spark', x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, c, w: 2.4, life: rnd(0.35, 0.7), drag: 0.93, g: 380 }, o));
  }
  function addFx(life, draw, extra) { fx.push(Object.assign({ t: 0, life, draw }, extra)); }

  // ------------------------------------------------------------ building blocks
  function flash(x, y, r, color, life = 0.35, a = 1) {
    addFx(life, (e, k) => {
      const s = r * (0.6 + k * 0.9);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (1 - k) * (1 - k) * a;
      ctx.drawImage(glowSprite(rgba(color, 1), 128, 0.08), x - s, y - s, s * 2, s * 2);
      ctx.globalAlpha = 1;
    });
  }
  function shockwave(x, y, r, color, life = 0.55, width = 14, delay = 0) {
    addFx(life + delay, (e, k0) => {
      const t = e.t - delay;
      if (t < 0) return;
      const k = t / life;
      const ease = 1 - Math.pow(1 - k, 3);
      const rr = r * (0.15 + ease);
      ctx.globalCompositeOperation = 'lighter';
      // a bright ring with a soft halo on each side, like a pressure wave
      for (const [wm, am] of [[3.2, 0.12], [1.6, 0.28], [0.6, 0.9]]) {
        ctx.strokeStyle = rgba(color, (1 - k) * am);
        ctx.lineWidth = width * (1 - k * 0.7) * wm;
        ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.stroke();
      }
    });
  }
  function squareGlow(x, y, color, life = 0.6, a = 0.6) {
    addFx(life, (e, k) => {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = rgba(color, (1 - k) * a);
      ctx.fillRect(x - 50, y - 50, 100, 100);
    });
  }
  function shake(amount) { if (!reduced()) { shakeAmp = Math.max(shakeAmp, amount); shakeT = 0; } }
  function punch(amount, dur = 0.3) { if (!reduced() && host) { punchAmt = Math.max(punchAmt, amount); punchDur = dur; punchT = 0; start(); } }
  function smoke(x, y, n, tint = 'none', a = 0.55) {
    for (let i = 0; i < n; i++) {
      const ang = rnd(0, TAU), sp = rnd(10, 55);
      addPart({ kind: 'smoke', x: x + rnd(-14, 14), y: y + rnd(-10, 10), vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 18, drag: 0.96, g: -12, r: rnd(18, 32), life: rnd(0.9, 1.6), rot: rnd(0, TAU), vr: rnd(-0.8, 0.8), a, tint, delay: rnd(0, 0.06) });
    }
  }
  function burstSparks(x, y, n, colors, spMin, spMax, o = {}) {
    for (let i = 0; i < n; i++) addSpark(x, y, rnd(0, TAU), rnd(spMin, spMax), colors[i % colors.length], Object.assign({ delay: rnd(0, 0.03) }, o));
  }
  function shardPoly(s) {
    const n = 3 + (Math.random() * 3 | 0), pts = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU + rnd(-0.4, 0.4), r = s * rnd(0.5, 1); pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    return pts;
  }

  // ------------------------------------------------------------ the effects
  const api = { attach, clear, punch };

  api.land = (x, y) => {
    if (reduced()) return;
    shockwave(x, y, 46, '#ffffff', 0.35, 3);
    for (let i = 0; i < 6; i++) addPart({ kind: 'smoke', x: x + rnd(-20, 20), y: y + 34, vx: rnd(-40, 40), vy: rnd(-12, 0), drag: 0.93, r: rnd(8, 13), life: rnd(0.4, 0.6), a: 0.35, rot: rnd(0, TAU), tint: 'none' });
    start();
  };

  api.capture = (x, y, side = 'b', o = {}) => {
    const big = o.big ? 1.5 : 1;
    const body = side === 'w' ? ['#f4f1ea', '#dcd8cf', '#ffffff'] : ['#3d3a36', '#56524d', '#2a2825'];
    const edge = side === 'w' ? 'rgba(120,110,95,.8)' : 'rgba(255,255,255,.35)';
    const hot = o.color || '#ffb347';
    flash(x, y, 120 * big, hot, 0.32, 0.9);
    flash(x, y, 60 * big, '#ffffff', 0.16, 1);
    squareGlow(x, y, hot, 0.5, 0.45);
    scorch(x, y);
    streak(x, y, 220 * big, hot, 0.45, 0.8);
    if (reduced()) { start(); return; }
    shockwave(x, y, 135 * big, hot, 0.5, 8);
    shockwave(x, y, 90 * big, '#ffffff', 0.35, 4, 0.04);
    burstSparks(x, y, Math.round(34 * big), [hot, '#ffe08a', '#ffffff', '#ff7a3d'], 260, 720 * big);
    for (let i = 0; i < 18 * big; i++) {
      const ang = rnd(0, TAU), sp = rnd(140, 430) * big, s = rnd(5, 12);
      addPart({ kind: 'shard', x: x + rnd(-10, 10), y: y + rnd(-10, 10), vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 140, g: 900, drag: 0.985, rot: rnd(0, TAU), vr: rnd(-14, 14), spin: rnd(6, 16), life: rnd(0.7, 1.15), poly: shardPoly(s), c: body[i % 3], edge });
    }
    smoke(x, y, 9, side === 'w' ? 'none' : 'dark', 0.6);
    for (let i = 0; i < 14; i++) addPart({ kind: 'ember', x: x + rnd(-24, 24), y: y + rnd(-18, 18), vx: rnd(-40, 40), vy: rnd(-120, -40), g: -30, drag: 0.97, r: rnd(1.2, 2.6), c: i % 2 ? hot : '#ffd27a', life: rnd(0.8, 1.6), flicker: true, delay: rnd(0.05, 0.25), trail: [], trailLen: 5 });
    shake(5 * big);
    start();
  };

  api.check = (x, y) => {
    const red = '#ff3b30';
    addFx(0.9, (e, k) => {
      // pulsing danger glow under the king
      const p = Math.sin(k * Math.PI);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = p * 0.85;
      ctx.drawImage(glowSprite(rgba(red, 1), 128, 0.05), x - 75, y - 75, 150, 150);
      ctx.globalAlpha = 1;
    });
    if (reduced()) { start(); return; }
    shockwave(x, y, 95, red, 0.55, 6);
    shockwave(x, y, 95, red, 0.55, 4, 0.18);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      addSpark(x + Math.cos(a) * 44, y + Math.sin(a) * 44, a, rnd(120, 260), i % 2 ? red : '#ff9a8a', { g: 0, life: 0.45, w: 2 });
    }
    shake(2.5);
    start();
  };

  api.castle = (x1, y1, x2, y2) => {
    for (const [x, y, d] of [[x1, y1, 0], [x2, y2, 0.09]]) {
      addFx(0.5 + d, (e) => { if (e.t >= d) { /* timed spawn */ if (!e.done) { e.done = 1; spawnCastle(x, y); } } }, {});
    }
    start();
  };
  function spawnCastle(x, y) {
    shockwave(x, y, 70, '#ffffff', 0.4, 5);
    flash(x, y, 70, '#cfe8ff', 0.25, 0.6);
    if (!reduced()) {
      for (let i = 0; i < 10; i++) addPart({ kind: 'smoke', x: x + rnd(-30, 30), y: y + 36, vx: rnd(-90, 90), vy: rnd(-30, -5), drag: 0.92, r: rnd(10, 18), life: rnd(0.5, 0.9), a: 0.45, rot: rnd(0, TAU), tint: 'none' });
      shake(2.2);
    }
  }

  api.promote = (x, y) => {
    const gold = '#ffd34d';
    addFx(1.2, (e, k) => {
      // a pillar of light falling onto the square
      const a = Math.sin(Math.min(k * 2.2, 1) * Math.PI / 2) * (1 - k);
      const g = ctx.createLinearGradient(0, y - 420, 0, y + 50);
      g.addColorStop(0, rgba(gold, 0));
      g.addColorStop(0.75, rgba(gold, 0.35 * a));
      g.addColorStop(1, rgba('#ffffff', 0.8 * a));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      const w = 70 * (1 - k * 0.4);
      ctx.fillRect(x - w / 2, y - 420, w, 470);
    });
    flash(x, y, 110, gold, 0.6, 1);
    shockwave(x, y, 120, gold, 0.6, 7);
    streak(x, y, 300, gold, 0.8, 0.9);
    if (!reduced()) {
      for (let i = 0; i < 28; i++) addPart({ kind: 'star', x: x + rnd(-36, 36), y: y + rnd(-30, 40), vx: rnd(-15, 15), vy: rnd(-180, -60), drag: 0.97, r: rnd(2.5, 5), c: i % 3 ? gold : '#ffffff', life: rnd(0.7, 1.3), rot: rnd(0, 1), a: 1, delay: rnd(0, 0.4) });
    }
    start();
  };

  api.brilliant = (x, y) => {
    const teal = '#26c2a3';
    flash(x, y, 150, teal, 0.6, 1);
    shockwave(x, y, 160, teal, 0.7, 8);
    chromaWave(x, y, 110, 0.55, 4, 0.1);
    streak(x, y, 420, teal, 0.9, 0.9);
    lensFlare(x, y, teal, 1.3);
    addFx(1.1, (e, k) => {
      // spinning starburst rays
      const a = Math.sin(k * Math.PI) * 0.55;
      ctx.globalCompositeOperation = 'lighter';
      ctx.save(); ctx.translate(x, y); ctx.rotate(k * 1.2);
      for (let i = 0; i < 12; i++) {
        ctx.rotate(TAU / 12);
        const g = ctx.createLinearGradient(0, 0, 230, 0);
        g.addColorStop(0, rgba(teal, a)); g.addColorStop(1, rgba(teal, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(230, -9); ctx.lineTo(230, 9); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }, { clip: true });
    if (!reduced()) {
      burstSparks(x, y, 30, [teal, '#9ff5e2', '#ffffff'], 200, 520, { g: 120 });
      for (let i = 0; i < 16; i++) addPart({ kind: 'star', x: x + rnd(-90, 90), y: y + rnd(-90, 90), r: rnd(2.5, 5), c: i % 2 ? teal : '#ffffff', life: rnd(0.5, 1), rot: rnd(0, 1), a: 1, delay: rnd(0, 0.5) });
    }
    start();
  };

  // a Chess.com-style move-quality badge landing: the little "!!"/"!"/"??" circle already drawn in
  // the DOM gets a one-time board-level moment to go with it — a soft colour bloom under the square,
  // a quick ring, and a scatter of motes in the same colour so the badge actually feels like a payoff
  api.badge = (x, y, color, big = false) => {
    flash(x, y, big ? 95 : 65, color, 0.4, 0.8);
    shockwave(x, y, big ? 100 : 70, color, 0.5, big ? 7 : 5);
    squareGlow(x, y, color, 0.55, 0.3);
    if (reduced()) { start(); return; }
    burstSparks(x, y, big ? 22 : 12, [color, '#ffffff'], 120, big ? 320 : 220, { g: 180, life: 0.5 });
    for (let i = 0; i < (big ? 10 : 5); i++) addPart({ kind: 'star', x: x + rnd(-30, 30), y: y + rnd(-30, 30), r: rnd(2, 3.4), c: i % 2 ? color : '#ffffff', life: rnd(0.5, 0.9), rot: rnd(0, 1), a: 1, delay: rnd(0, 0.3) });
    start();
  };

  // a short pulse of light travelling along the best-move arrow, so the suggested line feels alive
  // instead of a static arrow sitting on the board. `pts` is the same [[x,y],...] path trail() takes.
  api.arrowFlow = (pts, color = '#81b64c') => {
    if (reduced() || pts.length < 2) return;
    let total = 0; const seg = [];
    for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); total += d; }
    const at = (dist) => {
      for (let i = 0; i < seg.length; i++) {
        if (dist <= seg[i] || i === seg.length - 1) { const f = seg[i] ? Math.min(1, dist / seg[i]) : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]; }
        dist -= seg[i];
      }
    };
    const n = 3, life = 1.05;
    for (let i = 0; i < n; i++) {
      addPart({
        kind: 'ember', x: pts[0][0], y: pts[0][1], r: 2.6, c: color, a: 0.9, life, delay: i * 0.3,
        vx: 0, vy: 0, drag: 1, g: 0, trail: [], trailLen: 8,
        step(p, k) { const xy = at(total * k); p.x = xy[0]; p.y = xy[1]; },
      });
    }
    start();
  };


  // ------------------------------------------------------------ cinematic extras
  // anamorphic lens streak: the long thin horizontal flare from film lenses
  function streak(x, y, len, color, life = 0.5, a = 0.9, delay = 0) {
    addFx(life + delay, (e) => {
      const t = e.t - delay;
      if (t < 0) return;
      const k = t / life, f = Math.sin(Math.min(k * 3, 1) * Math.PI / 2) * (1 - k);
      const L = len * (0.4 + k * 0.8);
      ctx.globalCompositeOperation = 'lighter';
      for (const [h, m] of [[10, 0.25], [3.5, 0.6], [1.2, 1]]) {
        const g = ctx.createLinearGradient(x - L, 0, x + L, 0);
        g.addColorStop(0, rgba(color, 0));
        g.addColorStop(0.5, rgba(m === 1 ? '#ffffff' : color, a * f * m));
        g.addColorStop(1, rgba(color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(x - L, y - h / 2, L * 2, h);
      }
    }, { z: 3 });
  }
  // lens flare ghosts: rings and hexagons strung along the line from the light through the centre
  function lensFlare(x, y, color, life = 1.4, delay = 0) {
    const ghosts = [[-0.35, 26, 0.18], [0.25, 14, 0.25], [0.55, 40, 0.12], [0.9, 20, 0.2], [1.3, 60, 0.08]];
    addFx(life + delay, (e) => {
      const t = e.t - delay;
      if (t < 0) return;
      const k = t / life, f = Math.sin(Math.min(k * 4, 1) * Math.PI / 2) * (1 - k) ;
      const cx = U / 2, cy = U / 2, dx = cx - x, dy = cy - y;
      ctx.globalCompositeOperation = 'lighter';
      ghosts.forEach(([d, r, a], i) => {
        const gx = cx + dx * d, gy = cy + dy * d;
        ctx.fillStyle = rgba(i % 2 ? color : '#9fd8ff', a * f);
        ctx.beginPath();
        if (i % 2) { for (let j = 0; j < 6; j++) { const an = j / 6 * TAU + 0.3; j ? ctx.lineTo(gx + Math.cos(an) * r, gy + Math.sin(an) * r) : ctx.moveTo(gx + Math.cos(an) * r, gy + Math.sin(an) * r); } ctx.closePath(); }
        else ctx.arc(gx, gy, r, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = rgba('#ffffff', a * f * 0.8);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      });
    }, { z: 3, clip: true });
  }
  // a shockwave split into red / cyan copies, like chromatic aberration in a camera lens
  function chromaWave(x, y, r, life = 0.8, width = 7, delay = 0) {
    shockwave(x - 3, y, r, '#ff3050', life, width, delay);
    shockwave(x + 3, y, r, '#30e0ff', life, width, delay);
    shockwave(x, y, r, '#ffffff', life, width * 0.6, delay);
  }
  // scorch: a burnt ring left on the square for a moment after a capture
  function scorch(x, y, life = 2.6) {
    addFx(life, (e, k) => {
      const a = (k < 0.05 ? k / 0.05 : 1 - (k - 0.05) / 0.95) * 0.55;
      const g = ctx.createRadialGradient(x, y, 18, x, y, 58);
      g.addColorStop(0, 'rgba(20,10,0,0)');
      g.addColorStop(0.55, `rgba(30,14,4,${a * 0.6})`);
      g.addColorStop(0.8, `rgba(255,120,30,${a * 0.35 * (1 - k)})`); // glowing rim that cools
      g.addColorStop(1, 'rgba(20,10,0,0)');
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = g;
      ctx.fillRect(x - 60, y - 60, 120, 120);
    }, { z: -1 });
  }
  // light trail that follows a moved piece's path, then fades; knights take their L-shaped path
  api.trail = (pts, color = '#bfe3ff') => {
    if (pts.length < 2) return;
    let total = 0; const seg = [];
    for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); total += d; }
    const at = (dist) => {
      for (let i = 0; i < seg.length; i++) {
        if (dist <= seg[i] || i === seg.length - 1) { const f = Math.min(1, dist / seg[i]); return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]; }
        dist -= seg[i];
      }
    };
    const life = 0.75, drawT = 0.16;
    addFx(life, (e) => {
      const head = Math.min(1, e.t / drawT) * total;
      const fade = e.t < drawT ? 1 : 1 - (e.t - drawT) / (life - drawT);
      const tail = Math.max(0, head - total * (0.25 + 0.75 * Math.min(1, e.t / drawT)));
      const N = 26;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      let prev = at(tail);
      for (let i = 1; i <= N; i++) {
        const d = tail + (head - tail) * (i / N), p = at(d), f = i / N;
        for (const [w, a] of [[26, 0.08], [12, 0.22], [4, 0.9]]) {
          ctx.strokeStyle = rgba(a > 0.5 ? '#ffffff' : color, a * f * fade);
          ctx.lineWidth = w * (0.35 + 0.65 * f);
          ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
        }
        prev = p;
      }
      if (e.t < drawT + 0.1) {
        const [hx, hy] = at(head), s = 70 * fade;
        ctx.globalAlpha = fade;
        ctx.drawImage(glowSprite(rgba(color, 1), 64, 0.1), hx - s / 2, hy - s / 2, s, s);
        ctx.globalAlpha = 1;
      }
    }, { z: 1 });
    // a few motes shed along the way
    if (!reduced()) for (let i = 0; i < 10; i++) {
      const [mx, my] = at(Math.random() * total);
      addPart({ kind: 'ember', x: mx + rnd(-6, 6), y: my + rnd(-6, 6), vx: rnd(-20, 20), vy: rnd(-40, -10), drag: 0.95, r: rnd(1, 1.8), c: color, life: rnd(0.4, 0.8), delay: rnd(0, 0.15), flicker: true });
    }
    start();
  };

  // ------------------------------------------------------------ the checkmate finale
  function firework(x, y, colors, delay) {
    const tx = x, ty = y;
    addPart({
      kind: 'rocket', x: tx + rnd(-30, 30), y: 860, vx: rnd(-40, 40), vy: -(860 - ty) / 0.55, drag: 1, g: 0,
      r: 2.6, c: '#ffe3a1', life: 0.55, delay, trail: [], trailLen: 10,
      onDie(p) {
        const n = 54, c1 = colors[(Math.random() * colors.length) | 0], c2 = colors[(Math.random() * colors.length) | 0];
        flash(p.x, p.y, 110, c1, 0.45, 0.9);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + rnd(-0.05, 0.05), sp = rnd(210, 330);
          addPart({ kind: 'ember', x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 170, drag: 0.955, r: rnd(1.6, 2.6), c: i % 2 ? c1 : c2, life: rnd(1.1, 1.7), flicker: true, trail: [], trailLen: 7 });
        }
        if (api.onPop) try { api.onPop(); } catch (_) {}
      },
    });
  }

  api.mate = (x, y) => {
    const gold = '#f7c631';
    // 1) a beat of slow motion and a darkening vignette that focuses on the king
    if (!reduced()) { timeScale = 0.35; slowUntil = performance.now() + 450; }
    addFx(3.2, (e, k) => {
      const a = (k < 0.12 ? k / 0.12 : k > 0.75 ? (1 - k) / 0.25 : 1) * 0.6;
      const g = ctx.createRadialGradient(x, y, 60, x, y, 760);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${a})`);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, U, U);
    }, { clip: true });
    // 2) god rays turning slowly behind the king
    addFx(3.2, (e, k) => {
      const a = Math.sin(Math.min(k * 1.4, 1) * Math.PI) * 0.22;
      ctx.globalCompositeOperation = 'lighter';
      ctx.save(); ctx.translate(x, y); ctx.rotate(e.t * 0.35);
      for (let i = 0; i < 16; i++) {
        ctx.rotate(TAU / 16);
        const len = 520 + (i % 3) * 90;
        const g = ctx.createLinearGradient(0, 0, len, 0);
        g.addColorStop(0, rgba(gold, a)); g.addColorStop(1, rgba(gold, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(len, -26); ctx.lineTo(len, 26); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }, { clip: true });
    // 3) the impact on the king
    flash(x, y, 170, gold, 0.55, 0.85);
    flash(x, y, 80, '#ffffff', 0.25, 0.9);
    squareGlow(x, y, '#fa412d', 1.4, 0.5);
    shockwave(x, y, 360, gold, 1.0, 12);
    chromaWave(x, y, 300, 0.85, 6, 0.12);
    streak(x, y, 700, gold, 1.4, 1);
    streak(x, y, 380, '#9fd8ff', 1.0, 0.7, 0.1);
    lensFlare(x, y, gold, 2.2, 0.05);
    shockwave(x, y, 420, '#fa412d', 1.2, 8, 0.25);
    if (reduced()) { start(); return; }
    burstSparks(x, y, 70, [gold, '#ffe9a8', '#ffffff', '#ff8a3d'], 300, 900, { life: rnd(0.6, 1), g: 300 });
    smoke(x, y, 6, 'none', 0.35); // light wisps only, so the mated king stays visible
    shake(9);
    // 4) fireworks over the board
    const cols = ['#f7c631', '#81b64c', '#48c1f9', '#fa412d', '#ffffff', '#ffa459', '#26c2a3'];
    [[200, 210, 0.35], [600, 170, 0.6], [400, 120, 0.85], [130, 360, 1.15], [670, 330, 1.35], [400, 260, 1.7]].forEach(([fx_, fy, d]) => firework(fx_, fy, cols, d));
    // 5) a confetti cannon from both bottom corners
    for (let i = 0; i < 140; i++) {
      const left = i % 2 === 0, ang = left ? rnd(-1.35, -0.85) : rnd(-2.3, -1.8), sp = rnd(650, 1100);
      addPart({ kind: 'confetti', x: left ? -10 : 810, y: 810, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, g: 520, drag: 0.955, w: rnd(9, 15), h: rnd(5, 8), c: cols[i % cols.length], rot: rnd(0, TAU), vr: rnd(-6, 6), spin: rnd(6, 13), life: rnd(2.6, 3.6), delay: 0.25 + rnd(0, 0.25) });
    }
    // 6) glitter that keeps falling for a while
    for (let i = 0; i < 40; i++) addPart({ kind: 'star', x: rnd(0, 800), y: rnd(-60, 300), vy: rnd(30, 70), r: rnd(2, 4), c: i % 2 ? gold : '#ffffff', life: rnd(1, 2), rot: rnd(0, 1), a: 0.9, delay: rnd(0.8, 2.6) });
    start();
  };

  globalThis.SFA_VFX = api;
})();
