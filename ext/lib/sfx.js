/* Stockfish Arrow — SFX engine (v7.4)
   Every sound is made live with the Web Audio API (no sound files): layered impacts, filtered
   noise, FM bells and a generated stereo reverb, all through a glue compressor so they sit
   together like a mixed soundtrack. They layer on top of the site's own move sounds.

   SFA_SFX.play(name, {pan, vol})   capture | capture-big | check | castle | promote | mate |
                                     brilliant | great | best | blunder | swing | pop | done | solve
   SFA_SFX.volume(0..1)                                                                          */
(() => {
  if (globalThis.SFA_SFX) return;
  let ac = null, master = null, bus = null, verb = null, verbSend = null, noiseBuf = null, vol = 0.7;

  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return ac; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ac = new AC({ latencyHint: 'interactive' });
    // glue compressor + gentle limiter, so stacked layers never clip
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.18;
    master = ac.createGain(); master.gain.value = vol;
    bus = ac.createGain();
    bus.connect(comp).connect(master).connect(ac.destination);
    // stereo reverb: an impulse of decaying, slightly different noise in each ear
    verb = ac.createConvolver();
    const len = Math.round(ac.sampleRate * 2.4), ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) { const t = i / len; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * (i < 200 ? i / 200 : 1); }
    }
    verb.buffer = ir;
    const verbTone = ac.createBiquadFilter(); verbTone.type = 'lowpass'; verbTone.frequency.value = 5200;
    verbSend = ac.createGain(); verbSend.gain.value = 1;
    verbSend.connect(verb).connect(verbTone).connect(bus);
    // one shared white-noise buffer
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    return ac;
  }

  // ------------------------------------------------------------ building blocks
  // out(): a gain → panner chain feeding the bus and (optionally) the reverb
  function out(t, pan = 0, wet = 0.2) {
    const g = ac.createGain();
    const p = ac.createStereoPanner ? ac.createStereoPanner() : null;
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(bus); } else g.connect(bus);
    if (wet > 0) { const w = ac.createGain(); w.gain.value = wet; g.connect(w).connect(verbSend); }
    return g;
  }
  function env(param, t, a, peak, d, end = 0.0001) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(peak, t + a);
    param.exponentialRampToValueAtTime(end, t + a + d);
  }
  // a pitched body hit: sine that drops in pitch (the "thump")
  function thump(t, f0, f1, dur, level, dest) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
    env(g.gain, t, 0.004, level, dur);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }
  // filtered noise burst (cracks, whooshes, debris)
  function noise(t, dur, level, dest, type = 'bandpass', f0 = 2000, f1 = f0, q = 1, attack = 0.002) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; s.loop = true;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    env(g.gain, t, attack, level, dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + attack + 0.05);
  }
  // FM bell: carrier + inharmonic modulator, bright attack that mellows
  function bell(t, f, dur, level, dest, ratio = 3.5, index = 2.2) {
    const c = ac.createOscillator(), m = ac.createOscillator(), mg = ac.createGain(), g = ac.createGain();
    c.frequency.value = f; m.frequency.value = f * ratio;
    mg.gain.setValueAtTime(f * index, t);
    mg.gain.exponentialRampToValueAtTime(f * 0.05, t + dur * 0.7);
    m.connect(mg).connect(c.frequency);
    env(g.gain, t, 0.003, level, dur);
    c.connect(g).connect(dest);
    c.start(t); m.start(t); c.stop(t + dur + 0.05); m.stop(t + dur + 0.05);
  }
  // detuned synth pad / stab
  function stab(t, freqs, dur, level, dest, type = 'sawtooth', cut0 = 3000, cut1 = 400) {
    const f = ac.createBiquadFilter(), g = ac.createGain();
    f.type = 'lowpass'; f.Q.value = 4;
    f.frequency.setValueAtTime(cut0, t); f.frequency.exponentialRampToValueAtTime(cut1, t + dur);
    env(g.gain, t, 0.01, level, dur);
    f.connect(g).connect(dest);
    for (const fr of freqs) for (const det of [-9, 9]) {
      const o = ac.createOscillator(); o.type = type; o.frequency.value = fr; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  // ------------------------------------------------------------ the sounds
  const S = {
    capture(t, o) {
      const d = out(t, o.pan, 0.22), big = o.big ? 1.35 : 1;
      thump(t, 190 * big, 42, 0.32, 0.95, d);                      // body impact
      noise(t, 0.07, 0.7, d, 'bandpass', 3200, 1400, 0.9);           // crack
      noise(t, 0.35, 0.35, d, 'lowpass', 1800, 120, 0.7, 0.004);     // crumble
      for (let i = 0; i < 7; i++) noise(t + 0.04 + Math.random() * 0.25, 0.03, 0.12 + Math.random() * 0.12, d, 'highpass', 4000 + Math.random() * 3000, 3000, 0.7); // debris ticks
      bell(t + 0.01, 1760 + Math.random() * 200, 0.5, 0.06, out(t, o.pan, 0.6), 2.7, 1.2); // glassy shimmer
    },
    'capture-big'(t, o) { S.capture(t, Object.assign({}, o, { big: true })); thump(t, 70, 30, 0.6, 0.6, out(t, 0, 0.3)); },
    check(t, o) {
      const d = out(t, o.pan, 0.35);
      stab(t, [146.8, 155.6], 0.55, 0.22, d, 'sawtooth', 2600, 200);   // tense minor-second stab
      bell(t, 1174.7, 0.9, 0.12, d, 1.41, 3.5);                        // metallic alarm ping
      bell(t + 0.11, 1108.7, 0.8, 0.08, d, 1.41, 3);
      noise(t, 0.25, 0.18, d, 'bandpass', 900, 4000, 2, 0.05);         // reverse-ish swell
    },
    castle(t, o) {
      const d = out(t, o.pan, 0.2);
      thump(t, 150, 55, 0.2, 0.7, d);
      noise(t, 0.05, 0.4, d, 'bandpass', 2400, 1200, 1);
      thump(t + 0.09, 130, 50, 0.22, 0.75, d);
      noise(t + 0.09, 0.05, 0.4, d, 'bandpass', 2000, 1000, 1);
      noise(t - 0.02, 0.18, 0.18, d, 'bandpass', 500, 3000, 1.5, 0.08); // whoosh between
    },
    promote(t, o) {
      const d = out(t, o.pan, 0.5);
      [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => bell(t + i * 0.055, f, 1.1, 0.1, d, 2, 1.5));
      noise(t, 0.6, 0.15, d, 'highpass', 3000, 9000, 0.5, 0.2);
      stab(t + 0.25, [523.3, 659.3, 784], 1.2, 0.06, d, 'triangle', 4000, 900);
    },
    brilliant(t, o) {
      const d = out(t, o.pan, 0.55);
      [783.99, 987.77, 1174.66, 1567.98, 1975.53].forEach((f, i) => bell(t + i * 0.07, f, 1.4, 0.09, d, 3.01, 1.6));
      noise(t, 0.9, 0.12, d, 'highpass', 5000, 12000, 0.5, 0.3);
      stab(t + 0.05, [392, 493.9, 587.3], 1.4, 0.05, d, 'triangle', 3500, 700);
    },
    great(t, o) { const d = out(t, o.pan, 0.45); [659.3, 987.8].forEach((f, i) => bell(t + i * 0.08, f, 0.9, 0.1, d, 3, 1.4)); },
    best(t, o) { const d = out(t, o.pan, 0.4); bell(t, 880, 0.6, 0.08, d, 3, 1.2); },
    blunder(t, o) {
      const d = out(t, o.pan, 0.35);
      const osc = ac.createOscillator(), g = ac.createGain();
      osc.type = 'triangle'; osc.frequency.setValueAtTime(330, t); osc.frequency.exponentialRampToValueAtTime(110, t + 0.5);
      env(g.gain, t, 0.01, 0.2, 0.55); osc.connect(g).connect(d); osc.start(t); osc.stop(t + 0.6);
      thump(t, 90, 40, 0.4, 0.4, d);
    },
    swing(t, o) { noise(t, 0.4, 0.14, out(t, o.pan, 0.3), 'bandpass', 400, 3500, 1.8, 0.15); },
    pop(t, o) {
      const d = out(t, o.pan, 0.5);
      thump(t, 110, 40, 0.25, 0.35, d);
      noise(t, 0.04, 0.3, d, 'highpass', 2500, 2000, 0.7);
      for (let i = 0; i < 10; i++) noise(t + 0.05 + Math.random() * 0.7, 0.02, 0.05 + Math.random() * 0.06, d, 'highpass', 6000, 5000, 0.5); // crackle
    },
    mate(t, o) {
      const d = out(t, 0, 0.45), wet = out(t, 0, 0.9);
      noise(t - 0.0, 0.5, 0.25, d, 'bandpass', 200, 2500, 1.2, 0.25);  // riser into the hit
      thump(t + 0.12, 95, 28, 1.6, 1.0, d);                             // sub drop
      noise(t + 0.12, 0.12, 0.8, d, 'bandpass', 2600, 900, 0.8);         // crack
      noise(t + 0.12, 1.4, 0.4, d, 'lowpass', 3000, 60, 0.6, 0.005);     // rumble tail
      stab(t + 0.14, [130.8, 196, 261.6], 2.4, 0.13, wet, 'sawtooth', 5000, 300); // power chord
      // victory bells: C major spread, cascading
      [523.3, 659.3, 784, 1046.5, 1318.5, 1568, 2093].forEach((f, i) => bell(t + 0.3 + i * 0.09, f, 2.2, 0.075, wet, 2, 1.8));
      bell(t + 1.05, 261.6, 3, 0.12, wet, 1.0, 0.6); // deep resolving tone
    },
    done(t, o) { const d = out(t, o.pan, 0.45); [523.3, 659.3, 784].forEach((f, i) => bell(t + i * 0.085, f, 1, 0.09, d, 2, 1.3)); },
    solve(t, o) { const d = out(t, o.pan, 0.45); [880, 1318.5].forEach((f, i) => bell(t + i * 0.085, f, 0.9, 0.09, d, 3, 1.3)); },
  };

  let lastPlay = {};
  const api = {
    play(name, o = {}) {
      try {
        if (!S[name] || !init()) return;
        const now = performance.now();
        if (now - (lastPlay[name] || 0) < 40) return; // no machine-gun doubles
        lastPlay[name] = now;
        const t = ac.currentTime + 0.012 + (o.delay || 0);
        S[name](t, o);
      } catch (_) {}
    },
    volume(v) { vol = Math.max(0, Math.min(1, v)); if (master) master.gain.setTargetAtTime(vol, ac.currentTime, 0.05); },
    unlock() { try { init(); } catch (_) {} },
  };
  globalThis.SFA_SFX = api;
})();
