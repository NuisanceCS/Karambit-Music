// The app's instrument sounds (Web Audio). Several synthesized voices, plus a recorded grand piano
// (Salamander Grand Piano by Alexander Holm, CC BY 3.0) when its samples are in samples/salamander/,
// and recorded guitars (samples/guitar-*/, see samples/GUITAR-SOURCES.txt).
(function () {
  const P = (window.PIANO = window.PIANO || {});
  let ctx = null, master = null, live = null, noiseBuf = null;
  let level = 0.8; // master gain: 0.8 at full volume
  const held = new Map(); // midi -> voice (for keys held down)
  const ringing = new Map(); // midi -> voice (keys let go while the sustain pedal holds them)
  const voices = new Set();

  function ensure() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      master = ctx.createGain();
      master.gain.value = level;
      master.connect(comp);
      comp.connect(ctx.destination);
      // Notes you play yourself (computer keys, a MIDI keyboard) skip the compressor: it looks 6 ms ahead, which
      // is felt when playing. A soft limiter with no delay keeps big chords from clipping instead (below 0.7 it
      // changes nothing; the compressor hardly changes how loud single notes and chords are either).
      live = ctx.createGain();
      live.gain.value = level;
      const pre = ctx.createGain(), lim = ctx.createWaveShaper();
      pre.gain.value = 0.5; // (the curve covers -2..2)
      const n = 2049, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const u = ((i / (n - 1)) * 2 - 1) * 2, a = Math.abs(u);
        curve[i] = a <= 0.7 ? u : Math.sign(u) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
      }
      lim.curve = curve;
      lim.oversample = 'none';
      live.connect(pre).connect(lim).connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function noise() {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.25), ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    return s;
  }
  // sine at f with its own gain envelope: starts at amp, dies away with time constant tau
  function partial(f, amp, tau, t, out, detune = 0) {
    const o = ctx.createOscillator();
    o.frequency.value = f;
    if (detune) o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.003);
    if (tau) g.gain.setTargetAtTime(0, t + 0.004, tau);
    o.connect(g).connect(out);
    o.start(t);
    return o;
  }

  // ---------------------------------------------------------------- the voices
  // Each returns { sources, env, length } (length: how long it rings if never released, seconds).

  // A modelled acoustic piano: slightly stretched harmonics that die away faster the higher they
  // are, two or three strings per note beating gently, a brighter tone when played harder, and the
  // soft knock of the hammer.
  function piano(m, vel, t, out) {
    const f = freq(m), v = vel / 127;
    const B = Math.min(0.002, 0.00012 * Math.pow(2, (m - 48) / 15)); // string stiffness
    const len = 0.7 + 7 * Math.pow(Math.max(0, (108 - m) / 87), 2);  // low notes ring for longer
    const sources = [];
    const strings = m < 35 ? 1 : m < 47 ? 2 : 3;
    for (let k = 1; k <= 16; k++) {
      const fk = k * f * Math.sqrt(1 + B * k * k);
      if (fk > 9000) break;
      const hammer = Math.abs(Math.sin(Math.PI * k / 7.5)) * 0.85 + 0.15; // hammer strikes ~1/7.5 along
      const amp = (hammer / Math.pow(k, 1.9 - 0.9 * v)) * 0.32;
      const tau = len / (1 + 0.45 * (k - 1)) / 3;
      for (let s = 0; s < (k <= 3 ? strings : 1); s++) {
        sources.push(partial(fk, amp / (k <= 3 ? strings : 1), tau, t, out, (s - (strings - 1) / 2) * 1.6));
      }
    }
    // hammer knock
    const n = noise(), bp = ctx.createBiquadFilter(), ng = ctx.createGain();
    bp.type = 'bandpass';
    bp.frequency.value = Math.min(5000, f * 4 + 400);
    bp.Q.value = 0.8;
    ng.gain.setValueAtTime(0.10 * v, t);
    ng.gain.setTargetAtTime(0, t, 0.008);
    n.connect(bp).connect(ng).connect(out);
    n.start(t);
    n.stop(t + 0.1);
    sources.push(n);
    return { sources, length: len * 1.6 };
  }

  // Felt piano: muffled, warm and quiet, like an upright with the soft pedal down.
  function soft(m, vel, t, out) {
    const f = freq(m), v = vel / 127;
    const len = 0.6 + 4 * Math.pow(Math.max(0, (108 - m) / 87), 2);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(6000, 500 + 1500 * v + f * 1.5);
    lp.Q.value = 0.3;
    lp.connect(out);
    const sources = [];
    for (let k = 1; k <= 7; k++) {
      if (k * f > 6000) break;
      const s = partial(k * f * (1 + 0.0002 * k * k), (0.4 / Math.pow(k, 2.4)), len / (1 + 0.7 * (k - 1)) / 3, t, lp, k === 1 ? 0 : 3);
      sources.push(s);
    }
    // felt thump
    const n = noise(), nl = ctx.createBiquadFilter(), ng = ctx.createGain();
    nl.type = 'lowpass';
    nl.frequency.value = 350;
    ng.gain.setValueAtTime(0.18 * v, t);
    ng.gain.setTargetAtTime(0, t, 0.015);
    n.connect(nl).connect(ng).connect(out);
    n.start(t);
    n.stop(t + 0.15);
    sources.push(n);
    return { sources, length: len * 1.4 };
  }

  // Electric piano (the bell-like tine sound of the 70s), made with frequency modulation.
  function epiano(m, vel, t, out) {
    const f = freq(m), v = vel / 127;
    const len = 1.2 + 2.5 * Math.max(0, (100 - m) / 80);
    const car = ctx.createOscillator();
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f;
    const idx = ctx.createGain();
    idx.gain.setValueAtTime(f * (0.8 + 2.2 * v), t);
    idx.gain.setTargetAtTime(f * 0.3, t, 0.25);
    mod.connect(idx).connect(car.frequency);
    const tine = ctx.createOscillator(); // the metallic "ping" at the start
    tine.frequency.value = f * 14;
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(f * 2 * v, t);
    tg.gain.setTargetAtTime(0, t, 0.03);
    tine.connect(tg).connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.003, len / 3);
    car.connect(g).connect(out);
    for (const o of [car, mod, tine]) o.start(t);
    return { sources: [car, mod, tine], length: len * 1.5 };
  }

  // Music box: a plucked steel tine, pure and short, with its out-of-tune overtones.
  function musicbox(m, vel, t, out) {
    const f = freq(m);
    const len = 0.8 + 1.5 * Math.max(0, (110 - m) / 60);
    const sources = [
      partial(f, 0.32, len / 3, t, out),
      partial(f * 2, 0.05, len / 6, t, out),
      partial(f * 5.4, 0.07, len / 12, t, out),
      partial(f * 8.93, 0.03, len / 20, t, out),
    ];
    return { sources, length: len * 1.2 };
  }

  // Organ: steady drawbar tones that last as long as the key is held.
  function organ(m, vel, t, out) {
    const f = freq(m);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.012);
    g.connect(out);
    const sources = [[0.5, 0.16], [1, 0.22], [2, 0.14], [3, 0.08], [4, 0.07], [6, 0.03]]
      .filter(([r]) => r * f < 9000)
      .map(([r, a]) => partial(f * r, a, 0, t, g));
    return { sources, length: 30, sustain: true };
  }

  // The app's original simple sound.
  function classic(m, vel, t, out) {
    const f = freq(m);
    const peak = 0.12 + 0.28 * (vel / 127);
    const decay = 0.35 + Math.max(0, (100 - m) / 45);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.006);
    env.gain.setTargetAtTime(peak * 0.35, t + 0.006, 0.12);
    env.gain.setTargetAtTime(0, t + 0.25, decay);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(12000, f * 8), t);
    lp.frequency.setTargetAtTime(Math.min(8000, f * 3), t, 0.4);
    const sources = [[1, 'triangle', 1], [2, 'sine', 0.35], [3, 'sine', 0.12]].map(([mult, type, g]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * mult;
      const gn = ctx.createGain();
      gn.gain.value = g;
      o.connect(gn).connect(lp);
      o.start(t);
      return o;
    });
    lp.connect(env).connect(out);
    return { sources, length: decay * 6 + 1 };
  }

  // ---------------------------------------------------------------- recorded grand piano
  // Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0 (creativecommons.org/licenses/by/3.0/).
  // One recording every 3 keys (A, C, D#, F# from A0 to C8); notes in between are pitched from the nearest.
  const SAMPLE_NAMES = ['A0', 'C1', 'Ds1', 'Fs1', 'A1', 'C2', 'Ds2', 'Fs2', 'A2', 'C3', 'Ds3', 'Fs3', 'A3', 'C4', 'Ds4', 'Fs4',
    'A4', 'C5', 'Ds5', 'Fs5', 'A5', 'C6', 'Ds6', 'Fs6', 'A6', 'C7', 'Ds7', 'Fs7', 'A7', 'C8'];
  const sampled = { buffers: new Map(), starts: new Map(), state: 'none', promise: null }; // state: none | loading | ready | missing
  // Where the sound starts in a recording: they begin with 4 to 20 ms of silence, which would be heard as a delay
  // when playing. Playback starts 1 ms before the first sound, so the attack is kept whole.
  function soundStart(buf) {
    const d = buf.getChannelData(0), n = Math.min(d.length, Math.round(buf.sampleRate * 0.5));
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < n; i++) if (Math.abs(d[i]) > peak * 0.01) return Math.max(0, i / buf.sampleRate - 0.001);
    return 0;
  }
  function loadSamples(onProgress) {
    if (sampled.promise) return sampled.promise;
    ensure();
    sampled.state = 'loading';
    let done = 0;
    sampled.promise = Promise.all(SAMPLE_NAMES.map(async (name, i) => {
      const r = await fetch('samples/salamander/' + name + '.mp3');
      if (!r.ok) throw new Error('missing ' + name);
      const buf = await ctx.decodeAudioData(await r.arrayBuffer());
      sampled.buffers.set(21 + i * 3, buf);
      sampled.starts.set(21 + i * 3, soundStart(buf));
      onProgress && onProgress(++done / SAMPLE_NAMES.length);
    })).then(() => { sampled.state = 'ready'; return true; })
      .catch((e) => { console.warn('Recorded piano not available:', e.message); sampled.state = 'missing'; sampled.promise = null; sampled.buffers.clear(); return false; });
    return sampled.promise;
  }
  function grand(m, vel, t, out) {
    if (sampled.state !== 'ready') return piano(m, vel, t, out); // until the recordings have loaded
    const base = Math.max(21, Math.min(108, 21 + Math.round((m - 21) / 3) * 3));
    const buf = sampled.buffers.get(base);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.pow(2, (m - base) / 12);
    const v = vel / 127;
    const lp = ctx.createBiquadFilter(); // softer playing sounds darker, not just quieter
    lp.type = 'lowpass';
    lp.frequency.value = 1200 + 14000 * v * v;
    const g = ctx.createGain();
    g.gain.value = 0.25 + 0.95 * v;
    src.connect(lp).connect(g).connect(out);
    const from = sampled.starts.get(base) || 0;
    src.start(t, from);
    return { sources: [src], length: (buf.duration - from) / src.playbackRate.value };
  }

  // ---------------------------------------------------------------- guitars (plucked strings)
  // Karplus-Strong: a short burst of noise runs round a loop one period long, losing a little of its top
  // end on every trip, much like a plucked string ringing out. Each note is worked out once and kept.
  const GUITARS = {
    acoustic: { bright: 0.6, t60: [3.4, 1.0], pos: 0.14, body: [[110, 5, 1.2], [230, 3, 1.4], [3000, 2, 0.9]], gain: 0.9, lp: 9000 },
    nylon: { bright: 0.32, t60: [2.8, 0.9], pos: 0.18, body: [[100, 5, 1.2], [210, 2.5, 1.4]], gain: 1.0, lp: 4000 },
    electric: { bright: 0.72, t60: [5, 2.2], pos: 0.1, body: [[900, 2, 0.7]], gain: 0.75, lp: 5200, hp: 85 },
  };
  const plucked = new Map();
  function pluckBuffer(kind, m, rate) {
    const key = kind + ':' + m + ':' + rate;
    let buf = plucked.get(key);
    if (buf) return buf;
    const k = GUITARS[kind];
    const f = freq(m), N = rate / f;
    const t60 = Math.max(k.t60[1], k.t60[0] - ((m - 40) * (k.t60[0] - k.t60[1])) / 40);
    const len = Math.ceil(rate * Math.min(5, t60));
    const y = new Float32Array(len);
    const D = Math.max(2, Math.floor(N - 0.5)), frac = N - 0.5 - D;
    const loss = Math.pow(10, -3 / (t60 * f)); // per trip round the string: down 60 dB after t60 seconds
    // the pluck: smoothed noise, minus a delayed copy (plucking part way along the string mutes some overtones)
    const ex = new Float32Array(D + 3);
    let lp = 0, mean = 0;
    for (let i = 0; i < ex.length; i++) { lp += k.bright * (Math.random() * 2 - 1 - lp); ex[i] = lp; mean += lp; }
    mean /= ex.length;
    const pp = Math.max(1, Math.round(N * k.pos));
    for (let i = 0; i < ex.length && i < len; i++) y[i] = ex[i] - mean - (i >= pp ? 0.85 * (ex[i - pp] - mean) : 0);
    for (let i = D + 3; i < len; i++) {
      const a = 0.5 * (y[i - D] + y[i - D - 1]), b = 0.5 * (y[i - D - 1] + y[i - D - 2]);
      y[i] = loss * ((1 - frac) * a + frac * b);
    }
    let peak = 0;
    for (let i = 0; i < Math.min(len, D * 8); i++) peak = Math.max(peak, Math.abs(y[i]));
    const norm = peak ? 0.6 / peak : 1;
    for (let i = 0; i < len; i++) y[i] *= norm;
    for (let i = Math.max(0, len - 2000); i < len; i++) y[i] *= (len - i) / 2000; // no click at the very end
    buf = new AudioBuffer({ length: len, sampleRate: rate, numberOfChannels: 1 });
    buf.copyToChannel(y, 0);
    if (plucked.size > 150) plucked.delete(plucked.keys().next().value);
    plucked.set(key, buf);
    return buf;
  }
  const pluckedGuitar = (kind) => (m, vel, t, out) => {
    const k = GUITARS[kind];
    const buf = pluckBuffer(kind, m, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const v = vel / 127;
    const lpf = ctx.createBiquadFilter(); // softer picking sounds darker
    lpf.type = 'lowpass';
    lpf.frequency.value = k.lp * (0.45 + 0.55 * v);
    let node = src.connect(lpf);
    for (const [fq, db, q] of k.body) {
      const b = ctx.createBiquadFilter();
      b.type = 'peaking'; b.frequency.value = fq; b.gain.value = db; b.Q.value = q;
      node = node.connect(b);
    }
    if (k.hp) { const h = ctx.createBiquadFilter(); h.type = 'highpass'; h.frequency.value = k.hp; node = node.connect(h); }
    const g = ctx.createGain();
    g.gain.value = k.gain * (0.35 + 0.75 * v);
    node.connect(g).connect(out);
    src.start(t);
    return { sources: [src], length: buf.duration };
  };

  // ---------------------------------------------------------------- recorded guitars
  // From the tonejs-instruments sample collection (github.com/nbrosowsky/tonejs-instruments, CC BY 3.0):
  // steel-string: University of Iowa Electronic Music Studios recordings (free for any use);
  // nylon: "ClassicalGuitar-multisampled" by quartertone on Freesound (CC BY 4.0);
  // clean electric: Karoryfer Samples (free). Notes in between are pitched from the nearest recording.
  // Until a guitar's recordings have loaded (or if they're missing) it uses the plucked-string model above.
  const GTR_SAMPLES = {
    acoustic: { dir: 'guitar-acoustic', notes: 'A2 A3 A4 As2 As3 As4 B2 B3 B4 C3 C4 C5 Cs3 Cs4 Cs5 D2 D3 D4 D5 Ds2 Ds3 Ds4 E2 E3 E4 F2 F3 F4 Fs2 Fs3 Fs4 G2 G3 G4 Gs2 Gs3 Gs4' },
    nylon: { dir: 'guitar-nylon', notes: 'A2 A3 A4 A5 As5 B1 B2 B3 B4 Cs3 Cs4 Cs5 D2 D3 Ds4 Ds5 E2 E3 E4 E5 Fs2 Fs3 Fs4 Fs5 G3 G5 Gs2 Gs4 Gs5' },
    electric: { dir: 'guitar-electric', gain: 1.4, notes: 'A2 A3 A4 A5 C3 C4 C5 C6 Cs2 Ds3 Ds4 Ds5 E2 Fs2 Fs3 Fs4 Fs5' },
  };
  const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const midiOfName = (n) => { const m = /^([A-G])(s?)(\d)$/.exec(n); return 12 * (+m[3] + 1) + NOTE_PC[m[1]] + (m[2] ? 1 : 0); };
  const gtrSets = {}; // kind -> { buffers: midi -> { buf, norm }, list: recorded midis, state, promise }
  function loadGuitar(kind) {
    const spec = GTR_SAMPLES[kind];
    if (!spec) return Promise.resolve(false);
    const st = gtrSets[kind] || (gtrSets[kind] = { buffers: new Map(), list: [], state: 'none', promise: null });
    if (st.promise) return st.promise;
    ensure();
    st.state = 'loading';
    st.promise = Promise.all(spec.notes.split(' ').map(async (name) => {
      const r = await fetch(`samples/${spec.dir}/${name}.mp3`);
      if (!r.ok) throw new Error('missing ' + name);
      const buf = await ctx.decodeAudioData(await r.arrayBuffer());
      // even out the recordings: each note's attack is brought to the same peak
      let peak = 0;
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0, n = Math.min(d.length, buf.sampleRate * 0.4); i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
      }
      st.buffers.set(midiOfName(name), { buf, norm: peak > 0.01 ? 0.6 / peak : 1, from: soundStart(buf) });
    })).then(() => { st.list = [...st.buffers.keys()].sort((a, b) => a - b); st.state = 'ready'; return true; })
      .catch((e) => { console.warn('Recorded guitar not available:', e.message); st.state = 'missing'; st.promise = null; st.buffers.clear(); return false; });
    return st.promise;
  }
  const guitar = (kind) => {
    const synth = pluckedGuitar(kind);
    return (m, vel, t, out) => {
      const st = gtrSets[kind];
      if (!st || st.state !== 'ready') return synth(m, vel, t, out);
      let base = st.list[0]; // the nearest recording (the lower one on a tie: pitching up sounds more natural)
      for (const x of st.list) if (Math.abs(x - m) < Math.abs(base - m)) base = x;
      const { buf, norm, from } = st.buffers.get(base);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.pow(2, (m - base) / 12);
      const v = vel / 127;
      const lp = ctx.createBiquadFilter(); // softer picking sounds darker
      lp.type = 'lowpass';
      lp.frequency.value = 1800 + 13000 * v * v;
      const g = ctx.createGain();
      g.gain.value = norm * 0.9 * (GTR_SAMPLES[kind].gain || 1) * (0.35 + 0.75 * v);
      src.connect(lp).connect(g).connect(out);
      src.start(t, from);
      return { sources: [src], length: (buf.duration - from) / src.playbackRate.value };
    };
  };

  // ---------------------------------------------------------------- the amp for the heavy guitar
  // Every note of the heavy guitar goes through one amp together, as with a real one (a chord distorts as a
  // whole, which is what gives a power chord its growl): a mid push, two stages of overdrive, then a
  // speaker cabinet's tone (thump in the lows, scooped mids, no fizz up top). One amp per audio context.
  const amps = new WeakMap();
  function shaper(c, drive) {
    const n = 2048, curve = new Float32Array(n), norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * drive) / norm; }
    const w = c.createWaveShaper();
    w.curve = curve;
    w.oversample = '4x';
    return w;
  }
  function heavyAmp(c, dest) {
    let byDest = amps.get(c);
    if (!byDest) amps.set(c, (byDest = new Map()));
    if (byDest.has(dest)) return byDest.get(dest);
    const node = (type, f, g, q) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; if (g != null) b.gain.value = g; if (q != null) b.Q.value = q; return b; };
    const input = c.createGain();
    const chain = [
      node('highpass', 90, null, 0.7),     // keep the low end tight before the drive
      node('peaking', 900, 7, 0.8),        // push the mids into the drive
      Object.assign(c.createGain(), {}),   // drive
      shaper(c, 2.5),
      node('lowpass', 7000, null, 0.5),
      Object.assign(c.createGain(), {}),
      shaper(c, 1.6),
      node('peaking', 110, 5, 1),          // the cabinet: thump
      node('peaking', 480, -7, 0.9),       //   scooped mids
      node('peaking', 2400, 4, 1.2),       //   bite
      node('lowpass', 5200, null, 0.8),    //   no fizz
      node('lowpass', 6500, null, 0.6),
      Object.assign(c.createGain(), {}),   // level
    ];
    chain[2].gain.value = 18;
    chain[5].gain.value = 3;
    chain[12].gain.value = 0.18;
    let n = input;
    for (const x of chain) n = n.connect(x);
    n.connect(dest);
    byDest.set(dest, input);
    return input;
  }

  const VOICES = {
    acoustic: { name: 'Steel-string acoustic guitar', make: guitar('acoustic'), guitar: true },
    nylon: { name: 'Nylon-string (classical) guitar', make: guitar('nylon'), guitar: true },
    electric: { name: 'Clean electric guitar', make: guitar('electric'), guitar: true },
    metal: { name: 'Heavy distorted electric (metal)', make: guitar('electric'), guitar: true, samples: 'electric', bus: heavyAmp },
    grand: { name: 'Grand piano (recorded)', make: grand },
    piano: { name: 'Piano', make: piano },
    soft: { name: 'Soft felt piano', make: soft },
    epiano: { name: 'Electric piano', make: epiano },
    musicbox: { name: 'Music box', make: musicbox },
    organ: { name: 'Organ', make: organ },
    classic: { name: 'Simple (the original sound)', make: classic },
  };
  let current = 'piano';
  // which guitar's recordings a voice plays (the heavy guitar plays the clean electric's through its amp)
  const sampleKind = (key) => (VOICES[key] && VOICES[key].samples) || (GTR_SAMPLES[key] ? key : null);

  // `now`: a note you're playing yourself, heard straight away (and through the no-delay `live` path)
  function makeVoice(midi, vel, when, now) {
    ensure();
    const t = now ? ctx.currentTime : Math.max(ctx.currentTime, when || 0) + 0.002;
    const env = ctx.createGain(); // overall level, used to let go of the key
    const V = VOICES[current] || VOICES.piano;
    const dest = now ? live : master;
    env.connect(V.bus ? V.bus(ctx, dest) : dest);
    const made = V.make(midi, vel, t, env);
    const stopAt = (when) => made.sources.forEach((s) => { try { s.stop(when); } catch (e) {} });
    let releaseAt = Infinity;
    const voice = {
      // Let go of the key at `when`. Can be called again with an earlier time (stopping a note that was
      // scheduled to play, or to end, later): the earlier time wins.
      release(when = ctx.currentTime) {
        when = Math.max(when, ctx.currentTime);
        if (when >= releaseAt) return;
        releaseAt = when;
        const g = env.gain;
        g.cancelScheduledValues(when);
        g.setValueAtTime(1, when);
        g.setTargetAtTime(0, when, made.sustain ? 0.03 : 0.08); // the damper comes down
        stopAt(when + 0.6);
        setTimeout(() => env.disconnect(), (when - ctx.currentTime + 0.7) * 1000);
      },
    };
    voices.add(voice);
    stopAt(t + Math.min(made.length, 30)); // safety: nothing rings forever
    made.sources[0].onended = () => voices.delete(voice);
    return voice;
  }

  // Render notes to an AudioBuffer without playing them (for video export).
  // events: [{ midi, vel, at, dur }] in seconds; the sound fades out over the last `fadeOut` seconds.
  async function renderOffline(events, seconds, key, fadeOut, onProgress) {
    ensure();
    if (key === 'grand' && sampled.state !== 'ready' && !(await loadSamples())) key = 'piano';
    if (sampleKind(key)) await loadGuitar(sampleKind(key)); // (the plucked-string model if they're missing)
    const rate = ctx.sampleRate;
    const off = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
    const comp = off.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    const out = off.createGain();
    out.gain.value = 0.8;
    if (fadeOut) {
      out.gain.setValueAtTime(0.8, Math.max(0, seconds - fadeOut));
      out.gain.linearRampToValueAtTime(0, seconds);
    }
    out.connect(comp);
    comp.connect(off.destination);
    const evs = [...events].sort((a, b) => a.at - b.at);
    const voice = VOICES[key] || VOICES.piano;
    let next = 0;
    // Build the notes a few seconds at a time, so a long song never has thousands of sounds waiting at once
    const schedule = (until) => {
      const live = [ctx, noiseBuf];
      ctx = off; noiseBuf = null;
      try {
        for (; next < evs.length && evs[next].at < until; next++) {
          const e = evs[next];
          const t = Math.max(0, e.at);
          const env = off.createGain();
          env.connect(voice.bus ? voice.bus(off, out) : out);
          const made = voice.make(e.midi, e.vel, t, env);
          const rel = t + Math.max(0.08, e.dur);
          env.gain.setValueAtTime(1, rel);
          env.gain.setTargetAtTime(0, rel, made.sustain ? 0.03 : 0.08);
          const end = Math.min(t + Math.min(made.length, 30), rel + 0.6);
          for (const src of made.sources) { try { src.stop(end); } catch (err) {} }
        }
      } finally { [ctx, noiseBuf] = live; }
    };
    const STEP = 4;
    schedule(STEP * 2);
    for (let w = STEP; w < seconds; w += STEP) {
      off.suspend(w).then(() => { schedule(w + STEP * 2); onProgress && onProgress(w / seconds); off.resume(); });
    }
    const buf = await off.startRendering();
    onProgress && onProgress(1);
    return buf;
  }

  P.Synth = {
    renderOffline,
    ensure,
    get ctx() { return ctx; },
    // Volume, 0 (silent) to 1 (full)
    setVolume(v) {
      level = 0.8 * Math.max(0, Math.min(1, v));
      if (master) master.gain.setTargetAtTime(level, ctx.currentTime, 0.02);
      if (live) live.gain.setTargetAtTime(level, ctx.currentTime, 0.02);
    },
    get output() { ensure(); return master; }, // used by the self-test to feed the synth into the "microphone"
    voices: Object.fromEntries(Object.entries(VOICES).map(([k, v]) => [k, v.name])),
    isGuitarVoice: (k) => !!(VOICES[k] && VOICES[k].guitar),
    get voice() { return current; },
    // Switch sound. For the recorded piano this loads the recordings first (resolves false if they aren't installed).
    async setVoice(key, onProgress) {
      if (!VOICES[key]) key = 'piano';
      if (key === 'grand' && sampled.state !== 'ready') {
        const ok = await loadSamples(onProgress);
        if (!ok) return false;
      }
      if (sampleKind(key)) await loadGuitar(sampleKind(key)); // (the plucked-string model plays if they're missing)
      current = key;
      return true;
    },
    get samplesState() { return sampled.state; },
    guitarState: (kind) => (gtrSets[kind] ? gtrSets[kind].state : 'none'),
    // Play a note for a fixed length (seconds); `when` (audio clock time) plays it later, exactly on time
    play(midi, dur, vel = 80, when) {
      if (!ctx || ctx.state !== 'running') ensure();
      const t = Math.max(ctx.currentTime, when || 0);
      const v = makeVoice(midi, vel, t);
      v.release(t + Math.max(0.08, dur));
    },
    // A metronome tick (higher and louder on the first beat of the bar)
    click(accent, when) {
      ensure();
      const t = Math.max(ctx.currentTime, when || 0);
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = accent ? 1760 : 1175;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(accent ? 0.45 : 0.25, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + 0.07);
    },
    noteOn(midi, vel = 90) {
      if (held.has(midi)) held.get(midi).release();
      if (ringing.has(midi)) { ringing.get(midi).release(); ringing.delete(midi); } // struck again: the old one stops
      held.set(midi, makeVoice(midi, vel, 0, true));
    },
    // Let go of a key; `ring` (seconds) keeps it sounding that much longer, as if the sustain pedal held it
    noteOff(midi, ring = 0) {
      const v = held.get(midi);
      if (!v) return;
      held.delete(midi);
      if (ring > 0.02) { v.release(ctx.currentTime + ring); ringing.set(midi, v); }
      else v.release();
    },
    stopAll() {
      if (!ctx) return;
      for (const v of [...voices]) v.release();
      held.clear();
      ringing.clear();
    },
  };
})();
