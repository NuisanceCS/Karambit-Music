// Ways to "hear" the player:
//   1. A MIDI keyboard / digital piano over USB or Bluetooth (Web MIDI, most accurate)
//   2. The microphone listening to an acoustic piano (listens for the notes the song expects next)
//   3. The computer keyboard (for trying things out without a piano)
(function () {
  const P = (window.PIANO = window.PIANO || {});
  let H = { noteOn() {}, noteOff() {}, midiStatus() {} };

  // ------------------------------------------------------------ Web MIDI
  let midiAccess = null;

  function attachInputs() {
    const names = [];
    for (const input of midiAccess.inputs.values()) {
      input.onmidimessage = onMidiMessage;
      if (input.state !== 'disconnected') names.push(input.name);
    }
    H.midiStatus(names.length ? names.join(', ') : null);
  }

  function onMidiMessage(e) {
    const [st, d1, d2] = e.data;
    const type = st & 0xf0;
    if (type === 0x90 && d2 > 0) H.noteOn(d1, d2, 'midi');
    else if (type === 0x80 || (type === 0x90 && d2 === 0)) H.noteOff(d1, 'midi');
  }

  async function enableMidi() {
    if (!navigator.requestMIDIAccess) {
      H.midiStatus(null, 'This browser has no Web MIDI. Use Chrome or Edge for a MIDI keyboard.');
      return;
    }
    try {
      midiAccess = await navigator.requestMIDIAccess();
      midiAccess.onstatechange = attachInputs;
      attachInputs();
    } catch (err) {
      H.midiStatus(null, 'MIDI access was blocked: ' + err.message);
    }
  }

  // ------------------------------------------------------------ Computer keyboard
  const KEYMAP = {
    KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
    KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
  };
  let octaveBase = 60;
  const down = new Map();

  function isTyping(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox') || (t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'));
  }

  function onKeyDown(e) {
    if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyZ') { octaveBase = Math.max(24, octaveBase - 12); H.octave && H.octave(octaveBase); return; }
    if (e.code === 'KeyX') { octaveBase = Math.min(96, octaveBase + 12); H.octave && H.octave(octaveBase); return; }
    if (!(e.code in KEYMAP)) return;
    e.preventDefault();
    if (e.repeat || down.has(e.code)) return;
    const midi = octaveBase + KEYMAP[e.code];
    down.set(e.code, midi);
    H.noteOn(midi, 90, 'keys');
  }
  function onKeyUp(e) {
    const midi = down.get(e.code);
    if (midi == null) return;
    down.delete(e.code);
    H.noteOff(midi, 'keys');
  }

  // ------------------------------------------------------------ Microphone
  // Polyphonic pitch detection is hard in general, but here we know which notes should come next,
  // so for each expected note we only ask: "did the energy at this note's harmonics just jump up?"
  const WEIGHTS = [1, 0.8, 0.6, 0.4, 0.3];
  const mic = { on: false, stream: null, analyser: null, spec: null, wave: null, state: new Map(), free: new Map(), recent: new Map(), level: 0, threshold: 16, noise: null,
    leeway: 40, // how far out of tune (cents) a note may be and still count: guitars drift, pianos go out of tune
    // Below this pitch (Hz) the speaker or mic can't carry a note's fundamental, so a note is
    // recognised from its harmonics instead. Set by "Calibrate microphone" (0 = not calibrated).
    weakBelow: +(localStorage.getItem('keyfall.weakBelow') || 0) };

  // o: { deviceId (an audio interface, a USB guitar cable...; '' = the computer's default),
  //      channel ('both' | '1' | '2': an interface's input the guitar is plugged into) }
  async function enableMic(o = {}) {
    const ctx = P.Synth.ensure();
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };
    if (o.deviceId) audio.deviceId = { exact: o.deviceId };
    try {
      mic.stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (err) {
      if (!o.deviceId) throw err;
      delete audio.deviceId; // that device is gone (unplugged): use the default one
      mic.stream = await navigator.mediaDevices.getUserMedia({ audio });
    }
    const track = mic.stream.getAudioTracks()[0];
    mic.deviceLabel = track ? track.label : '';
    mic.deviceId = track && track.getSettings ? track.getSettings().deviceId || '' : '';
    const raw = ctx.createMediaStreamSource(mic.stream);
    // each input on its own, for the level meters and for listening to just one of them
    const split = ctx.createChannelSplitter(2);
    raw.connect(split);
    mic.chan = [0, 1].map((k) => {
      const a = ctx.createAnalyser();
      a.fftSize = 1024;
      split.connect(a, k);
      return a;
    });
    mic.chanBuf = new Float32Array(1024);
    let src = raw;
    if (o.channel === '1' || o.channel === '2') {
      src = ctx.createGain();
      split.connect(src, o.channel === '2' ? 1 : 0);
    }
    mic.input = src;
    mic.raw = raw;
    mic.analyser = ctx.createAnalyser();
    mic.analyser.fftSize = 8192;
    mic.analyser.smoothingTimeConstant = 0;
    src.connect(mic.analyser);
    // A second, much faster analyser that only listens for key strikes (sudden bursts of sound),
    // so a note played again while it is still ringing is still noticed.
    mic.fast = ctx.createAnalyser();
    mic.fast.fftSize = 1024;
    mic.fast.smoothingTimeConstant = 0;
    src.connect(mic.fast);
    mic.fastSpec = new Float32Array(mic.fast.frequencyBinCount);
    mic.energyHist = [];
    mic.onsetAt = -1;
    mic.spec = new Float32Array(mic.analyser.frequencyBinCount);
    mic.wave = new Float32Array(2048);
    mic.state.clear();
    mic.free.clear();
    mic.recent.clear();
    mic.noise = null; // relearn the room
    mic.on = true;
  }

  function disableMic() {
    setMonitor(null);
    mic.on = false;
    if (mic.stream) mic.stream.getTracks().forEach((t) => t.stop());
    mic.stream = null;
    mic.level = 0;
  }

  // targets: array of midi numbers we are currently listening for. Calls H.noteOn for each one heard.
  // range: the keyboard shown ({lo, hi}); the "any note" listener only looks there.
  function pollMic(targets, nowSec, range = { lo: 36, hi: 96 }) {
    if (!mic.on) return;
    const a = mic.analyser;
    a.getFloatTimeDomainData(mic.wave);
    let rms = 0;
    for (let i = 0; i < mic.wave.length; i++) rms += mic.wave[i] * mic.wave[i];
    mic.level = Math.sqrt(rms / mic.wave.length);

    a.getFloatFrequencyData(mic.spec);
    const spec = mic.spec;
    if (!isFinite(spec[100])) return; // no audio yet (right after the mic starts)
    const binHz = a.context.sampleRate / a.fftSize;

    // Room noise profile: the usual power at every frequency, learned over a few seconds.
    // Rooms are much noisier in the low range (hum, fans) than the high range, so every note
    // is compared with the noise at its own frequencies. Sudden loud sounds (notes) barely move it.
    const nb = Math.min(spec.length, Math.ceil(6000 / binHz));
    if (!mic.noise || mic.noise.length !== nb) {
      mic.noise = new Float64Array(nb);
      for (let b = 0; b < nb; b++) mic.noise[b] = Math.pow(10, spec[b] / 10);
      mic.learnUntil = nowSec + 1.5;
    }
    // For the first 1.5 s just learn the room quickly; after that, learn slowly so notes don't count as noise.
    const warming = nowSec < mic.learnUntil;
    for (let b = 0; b < nb; b++) {
      const p = Math.pow(10, spec[b] / 10);
      const n = mic.noise[b];
      // (quick to come down, slow to go up, so the fading tail of a note doesn't count as room noise)
      mic.noise[b] = n + (p - n) * (warming ? 0.15 : p < n ? 0.03 : p > n * 4 ? 0.0005 : 0.004);
    }
    mic.warming = warming;
    if (warming) return;

    // Strike detector: did the total sound (80 Hz - 6 kHz) in the last ~20 ms jump by 4 dB or more
    // compared with the quietest of the previous three checks (~75 ms)?
    mic.fast.getFloatFrequencyData(mic.fastSpec);
    {
      const fb = mic.fast.context.sampleRate / mic.fast.fftSize;
      const b0 = Math.ceil(80 / fb), b1 = Math.floor(6000 / fb);
      let e = 0;
      for (let b = b0; b <= b1; b++) e += Math.pow(10, mic.fastSpec[b] / 10);
      const hist = (mic.energyHist = mic.energyHist || []);
      if (hist.length >= 3) {
        const before = Math.min(...hist);
        mic.lastJump = 10 * Math.log10((e + 1e-30) / (before + 1e-30));
        if (mic.lastJump > 4) mic.onsetAt = nowSec;
      }
      hist.push(e);
      if (hist.length > 3) hist.shift();
    }
    const struck = (st) => nowSec - mic.onsetAt < 0.15 && mic.onsetAt > st.lastHit;

    const wanted = new Set(targets);
    for (const m of mic.state.keys()) if (!wanted.has(m)) mic.state.delete(m);

    // How far note m stands above the room noise (dB): all its harmonics together, and its
    // fundamental alone. The fundamental is what tells a note apart from the note an octave
    // lower, whose overtones land on the same frequencies.
    const peak = (f) => {
      const c = Math.round(f / binHz);
      const span = Math.max(1, Math.round(c * (Math.pow(2, mic.leeway / 1200) - 1)));
      let p = 0, n = 0;
      for (let b = c - span; b <= c + span; b++) {
        if (b <= 0 || b >= nb) continue;
        p = Math.max(p, Math.pow(10, spec[b] / 10));
        n = Math.max(n, mic.noise[b]);
      }
      return [p, n];
    };
    // Power right now, averaged over a few bins around f (used for the gaps between harmonics).
    const level = (f) => {
      const c = Math.round(f / binHz);
      let p = 0, k = 0;
      for (let b = c - 1; b <= c + 1; b++) if (b > 0 && b < nb) { p += Math.pow(10, spec[b] / 10); k++; }
      return k ? p / k : 1e-30;
    };
    const score = (m) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      let sig = 0, noise = 0, gaps = 0, h1 = 1, h1Peak = 0;
      for (let i = 0; i < WEIGHTS.length; i++) {
        const f = f0 * (i + 1);
        if (f >= 6000) break;
        const [p, n] = peak(f);
        sig += WEIGHTS[i] * p;
        noise += WEIGHTS[i] * n;
        // the quieter of the two gaps either side of this harmonic (the other may hold a chord note)
        gaps += WEIGHTS[i] * Math.min(level(f - f0 / 2), level(f + f0 / 2));
        if (i === 0) { h1 = p / (n + 1e-30); h1Peak = p; }
      }
      const gap1 = Math.min(level(f0 / 2), level(f0 * 1.5));
      return {
        all: 10 * Math.log10((sig + 1e-30) / (noise + 1e-30)), // above the room's usual noise
        h1: 10 * Math.log10(h1),
        tone: 10 * Math.log10((sig + 1e-30) / (gaps + 1e-30)), // peaks stand above the gaps between them
        tone1: 10 * Math.log10((h1Peak + 1e-30) / (gap1 + 1e-30)),
        abs: 10 * Math.log10(sig + 1e-30),
        top: 10 * Math.log10(h1Peak + 1e-30), // loudness of the fundamental alone (dBFS)
      };
    };

    // Louder than the notes a half step either side (rejects near-misses). Compared at each note's
    // exact frequency bin; at the very bottom neighbouring notes share a bin, so it can't tell.
    // The note is found where it actually rings (within the tuning leeway), and its neighbours are measured a
    // half step from there, so a string a little flat or sharp isn't beaten by the note next to it.
    const neighborOk = (m) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12), r = Math.pow(2, mic.leeway / 1200);
      let b = Math.round(f0 / binHz);
      for (let x = Math.max(1, Math.floor(f0 / r / binHz)); x <= Math.min(nb - 1, Math.ceil((f0 * r) / binHz)); x++) if (spec[x] > spec[b]) b = x;
      const bl = Math.round(b / 1.059463), bh = Math.round(b * 1.059463);
      return bl === b || bh === b || (spec[b] > spec[bl] + 1 && spec[b] > spec[bh] + 1);
    };

    const present = []; // expected notes that are sounding right now
    for (const m of wanted) {
      const s = score(m);
      let st = mic.state.get(m);
      if (!st) { st = { avg: s.all, base: s.all, avg1: s.h1, base1: s.h1, lastHit: -1 }; mic.state.set(m, st); }
      // Smooth a little, then remember the quietest point since the note was last heard.
      st.avg = 0.5 * st.avg + 0.5 * s.all;
      st.base = Math.min(st.base, st.avg);
      st.avg1 = 0.5 * st.avg1 + 0.5 * s.h1;
      st.base1 = Math.min(st.base1, st.avg1);
      const rise = s.all - st.base;
      const rise1 = s.h1 - st.base1;
      // 1. not digital silence, and a musical tone: clicks, taps and voices spread over all
      //    frequencies, a note has sharp peaks at its harmonics with quieter gaps in between
      let ok = s.abs > -90 && tonal(s);
      // 2. the note's harmonics together stand well above the room noise, and either just got
      //    louder or a key strike was just heard (a repeated note may not get much louder)
      const hit = struck(st);
      if (ok) ok = s.all > mic.threshold && (rise > 6 || rise1 > 8 || hit) && nowSec - st.lastHit > 0.15;
      // 3. its fundamental is there too. Its overtones alone could be a higher note
      //    (C3's overtones include C4 and G4). Laptop mics and small speakers carry low
      //    fundamentals weakly, so low notes get more leeway.
      if (ok) ok = s.h1 > mic.threshold - (m < 52 ? 14 : 6) && (rise1 > 4 || hit);
      // 4. louder than the notes a half step either side (rejects near-misses)
      //    Compared at each note's exact frequency bin; at the very bottom notes share a bin, so skip.
      if (ok) ok = neighborOk(m);
      const info = () => ({ snr: +s.all.toFixed(1), h1: +s.h1.toFixed(1), tone: +s.tone.toFixed(1), tone1: +s.tone1.toFixed(1), rise: +rise.toFixed(1), rise1: +rise1.toFixed(1), dBFS: +s.abs.toFixed(1) });
      if (mic.debugOn) (mic.debug = mic.debug || {})[m] = info();
      if (s.all > mic.threshold) present.push(m);
      if (ok) {
        mic.lastHit = { ...info(), threshold: mic.threshold };
        st.lastHit = nowSec;
        st.base = st.avg = s.all;
        st.base1 = st.avg1 = s.h1;
        mic.recent.set(m, nowSec);
        if (!mic.calib) emit(m, 'mic');
      }
    }

    // ---- Any note at all (so every key you play lights up, and wrong notes are shown on the right key).
    // Each key strike is transcribed once, ~120 ms after it, from only the sound that got louder at
    // that strike (notes still ringing from before, and the room, drop out). See transcribe().
    for (const [m, at] of mic.recent) if (nowSec - at > 0.4) mic.recent.delete(m);
    const hist = (mic.specHist = mic.specHist || []);
    // (bursts within 0.2 s of a strike count as part of it, unless it turned out to be just a click)
    if (mic.onsetAt !== mic.lastOnset && (mic.onsetAt - (mic.anyOnset || -9) > 0.2 || (mic.anyDone && !mic.anyFoundSome))) {
      mic.anyOnset = mic.onsetAt;
      mic.anyDone = false;
      // the sound just before the strike: the quietest each frequency was over the last ~100 ms
      // (the analyser hears ~170 ms at once, so the latest checks already hold some of the new note)
      const pre = (mic.pre = mic.pre && mic.pre.length === nb ? mic.pre : new Float64Array(nb));
      for (let b = 0; b < nb; b++) {
        let v = spec[b];
        for (let j = Math.max(0, hist.length - 4); j < hist.length; j++) if (hist[j][b] < v) v = hist[j][b];
        pre[b] = Math.pow(10, v / 10);
      }
    }
    const snap = hist.length >= 8 ? hist.shift() : new Float32Array(nb);
    snap.set(spec.subarray(0, nb));
    hist.push(snap);
    mic.lastOnset = mic.onsetAt;
    if (!mic.anyDone && mic.anyOnset > 0 && nowSec - mic.anyOnset >= 0.12) {
      mic.anyDone = true;
      const lo = Math.max(36, range.lo), hi = Math.min(100, range.hi);
      const dbg = mic.debugOn ? [] : null;
      const notes = transcribe(spec, nb, binHz, mic.pre, mic.noise, lo, hi, mic.threshold, dbg);
      mic.anyFoundSome = notes.length > 0;
      if (dbg) { mic.anyDebug = dbg; (mic.anyLog = mic.anyLog || []).push({ at: +nowSec.toFixed(2), dbg }); if (mic.anyLog.length > 12) mic.anyLog.shift(); }
      if (mic.calib) { mic.calib(notes, notes.probe); return; } // calibrating: report, don't play
      const shown = (mic.anyShown = mic.anyShown || new Map());
      for (const n of notes) {
        if (wanted.has(n.m) || mic.recent.has(n.m)) continue; // expected notes are handled above
        if (nowSec - (shown.get(n.m) || -1) < 0.25) continue;
        shown.set(n.m, nowSec);
        emit(n.m, 'mic-any');
      }
    }
  }

  // Works out which notes were just played from the sound that got louder at a key strike.
  // Each note shows up as a row of peaks at its harmonics (f, 2f, 3f...). Repeatedly: score every
  // key by how much of its harmonic row is there, take the best, check it isn't really the note an
  // octave lower, then take its share of those peaks away so its overtones aren't mistaken for more
  // notes (after Klapuri's iterative method). Returns [{m, sal, snr}], strongest first.
  function transcribe(spec, nb, binHz, pre, noise, lo, hi, thrDb, dbg) {
    const A = new Float64Array(nb); // amplitude of the new sound, where it stands above the room noise
    for (let b = 1; b < nb; b++) {
      const d = Math.pow(10, spec[b] / 10) - pre[b] * 1.26;
      A[b] = d > noise[b] * 4 ? Math.sqrt(d) : 0;
    }
    const maxF = (nb - 2) * binHz;
    // the peaks of note m's harmonics in A: [{k, a, b0, b1, bin}]
    const A0 = A.slice(); // as heard, before any note's share is taken away
    const partials = (m, arr = A) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      const out = [];
      for (let k = 1; k <= 12 && k * f0 < maxF; k++) {
        const c = (k * f0) / binHz;
        // a third of a semitone either side; piano strings' higher harmonics run a little sharp
        const lw = Math.max(0.018, Math.pow(2, mic.leeway / 1200) - 1); // the tuning leeway, at least a third of a semitone
        const b0 = Math.max(1, Math.round(c * (1 - lw)) - 1);
        const b1 = Math.min(nb - 1, Math.round(c * (1 + lw + 0.0003 * k * k)) + 1);
        let a = 0, bin = b0;
        for (let b = b0; b <= b1; b++) if (arr[b] > a) { a = arr[b]; bin = b; }
        out.push({ k, a, b0, b1, bin });
      }
      return out;
    };
    // how much of m's harmonic row is there; lower harmonics count for more
    const salience = (m) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      const ps = partials(m);
      let s = 0;
      for (const p of ps) s += ((f0 + 52) / (p.k * f0 + 320)) * p.a;
      return { m, f0, ps, s };
    };
    // a real peak, not a click: much stronger than the sound around it
    const peaky = (p, arr = A, factor = 3) => {
      if (!p || p.a <= 0) return false;
      const w = Math.max(4, Math.round(p.bin * 0.04));
      let sum = 0, n = 0;
      for (let b = Math.max(1, p.bin - w); b <= Math.min(nb - 1, p.bin + w); b++) {
        if (Math.abs(b - p.bin) <= Math.max(2, p.bin - p.b0)) continue;
        sum += arr[b]; n++;
      }
      return p.a > factor * (n ? sum / n : 0);
    };
    // a clear peak that stands well above the room noise, and isn't tiny next to `ref`
    const minPow = Math.pow(10, (thrDb - 8) / 10);
    // (below ~200 Hz a key's thump and the room rumble are loud and lumpy, so peaks there must stand out more)
    const strong = (p, ref = 0, arr = A) => !!p && p.a > 0.1 * ref && p.a * p.a > (noise[p.bin] || 1e-30) * minPow &&
      peaky(p, arr, p.bin * binHz < 200 ? 6 : 3);
    const notes = [];
    // for calibration: how loud middle C's first few harmonics came through, before anything is taken away
    notes.probe = partials(mic.calibNote || 60).slice(0, 4).map((p) => p.a);
    let first = 0;
    for (let it = 0; it < 8 && notes.length < 6; it++) {
      let best = null;
      for (let m = lo; m <= hi; m++) {
        if (notes.some((n) => Math.abs(n.m - m) <= 1)) continue;
        const r = salience(m);
        if (!best || r.s > best.s) best = r;
      }
      if (!best || best.s <= 0) break;
      // Octave check: if the note an octave lower has its own fundamental and its own 3rd harmonic
      // (which this note's harmonics don't include), that lower note is what was played.
      const picked = best.m;
      for (let guard = 0; guard < 2; guard++) {
        const L = best.m - 12;
        if (L < lo || notes.some((n) => n.m === L)) break;
        const low = salience(L);
        // (judged on the sound as heard: another note found earlier may have claimed the 3rd harmonic)
        const [l1, , l3] = partials(L, A0);
        const top = Math.max(...best.ps.slice(0, 3).map((p) => p.a));
        // (if this speaker or mic can't carry that low a fundamental, its 2nd and 3rd harmonics will do)
        if ((strong(l1, top, A0) || low.f0 < mic.weakBelow) && strong(l3, top, A0)) best = low;
        else break;
      }
      // Is it a real note? Its fundamental is there (low notes: small speakers and laptop mics
      // barely carry it, so its next two harmonics will do), it is a clean peak, and its loudest
      // harmonic stands well above the room noise.
      const [p1, p2, p3] = best.ps;
      const top = Math.max(...best.ps.slice(0, 4).map((p) => p.a));
      // (a real note also has more than one harmonic, unless it's so high the rest are out of range)
      const weak = best.f0 < Math.max(200, mic.weakBelow);
      const nStrong = best.ps.slice(0, 5).filter((p) => strong(p, top)).length;
      const hasRoot = (weak ? strong(p1, top) || (strong(p2, top) && strong(p3, top)) : strong(p1, top)) &&
        (best.f0 > 2000 || nStrong >= (best.f0 < 200 ? 3 : 2));
      let snr = -99;
      for (const p of best.ps.slice(0, 4)) {
        if (p.a <= 0) continue;
        const nz = noise[p.bin] || 1e-30;
        snr = Math.max(snr, 10 * Math.log10((p.a * p.a) / nz));
      }
      if (!first) first = best.s; // the strongest note of the strike; much quieter ones are just leftovers
      const loudEnough = snr > thrDb - 3 && best.s > 0.2 * first;
      if (dbg) dbg.push({ picked, m: best.m, s: +best.s.toExponential(2), hasRoot, snr: +snr.toFixed(1), amps: best.ps.slice(0, 6).map((p) => +(p.a / (top || 1)).toFixed(2)), nz1: best.ps[0] && +(10 * Math.log10((best.ps[0].a ** 2) / (noise[best.ps[0].bin] || 1e-30))).toFixed(1) });
      if (hasRoot && loudEnough) {
        notes.push({ m: best.m, sal: best.s, snr: +snr.toFixed(1) });
      }
      // Take this note's harmonics away. Only a harmonic that towers over its neighbours (another
      // note played on top of it, like C5 with C4) keeps the part that sticks out.
      const as = best.ps.map((p) => p.a);
      best.ps.forEach((p, i) => {
        if (p.a <= 0) return;
        const nbr = ((as[i - 1] || 0) + (as[i + 1] || 0)) / (i + 1 < as.length ? 2 : 1);
        const keep = hasRoot && loudEnough && i > 0 && nbr > 0 && p.a > 1.8 * nbr && p.a - nbr > 0.3 * top ? (p.a - nbr) / p.a : 0;
        for (let b = p.b0; b <= p.b1; b++) A[b] *= keep;
      });
    }
    return notes;
  }

  // A musical tone, not a click, tap or voice: its harmonics stand well above the gaps between
  // them. In a chord the other notes' harmonics can fill those gaps, so a note whose fundamental
  // is a very sharp peak (nothing at half or one and a half times its pitch) passes with less.
  function tonal(s) {
    return (s.tone > 14 && s.tone1 > 10) || (s.tone > 8 && s.tone1 > 25);
  }
  function emit(m, source) {
    if (mic.rec) mic.rec.log.push((mic.analyser.context.currentTime - mic.rec.t0).toFixed(2) + 's  ' + P.noteName(m) + (source === 'mic' ? '  (expected note)' : ''));
    H.noteOn(m, 80, source);
  }

  // ---- Recording what the microphone hears, so misheard notes can be looked into later.
  function startRecording(maxSec = 90) {
    if (!mic.on) throw new Error('Turn the microphone on first.');
    const ctx = mic.analyser.context;
    const src = mic.input || ctx.createMediaStreamSource(mic.stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const rec = { chunks: [], len: 0, rate: ctx.sampleRate, t0: ctx.currentTime, src, proc, log: [], maxSec };
    proc.onaudioprocess = (e) => {
      if (rec.len >= maxSec * rec.rate) return;
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      rec.chunks.push(d);
      rec.len += d.length;
    };
    src.connect(proc);
    proc.connect(ctx.destination); // needed for it to run; it outputs silence
    mic.rec = rec;
  }
  // Stops and returns { wav: Blob, log: string[] }
  function stopRecording() {
    const rec = mic.rec;
    if (!rec) return null;
    mic.rec = null;
    try { rec.src.disconnect(rec.proc); } catch (e) {} // (the input also feeds the listener: only unhook the recorder)
    rec.proc.disconnect();
    const n = rec.len, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rec.rate, true); v.setUint32(28, rec.rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    let o = 44;
    for (const c of rec.chunks) for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 0x7fff, true);
    return { wav: new Blob([buf], { type: 'audio/wav' }), log: rec.log, seconds: n / rec.rate };
  }

  // ------------------------------------------------------------ hearing a plugged-in guitar
  // o: null (off) or { tone: 'clean' | 'crunch' | 'drive', volume: 0-100 }. The guitar goes through a small amp:
  // a little drive, then a speaker-like filter that takes off the fizz.
  function setMonitor(o) {
    if (mic.mon) { try { mic.input.disconnect(mic.mon.first); } catch (e) {} mic.mon.out.disconnect(); mic.mon = null; }
    if (!o || !mic.on || !mic.input) return;
    const ctx = mic.input.context;
    const drive = { clean: 0, crunch: 8, drive: 40 }[o.tone] || 0;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 75;
    const pre = ctx.createGain(); pre.gain.value = 1 + drive / 6;
    let node = hp.connect(pre);
    if (drive) {
      const sh = ctx.createWaveShaper();
      const n = 2048, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * (1 + drive / 4)) / Math.tanh(1 + drive / 4); }
      sh.curve = curve;
      sh.oversample = '4x';
      node = node.connect(sh);
    }
    const cab = ctx.createBiquadFilter(); cab.type = 'lowpass'; cab.frequency.value = drive ? 4600 : 7500; cab.Q.value = 0.8;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 800; mid.gain.value = drive ? 3 : 1;
    const out = ctx.createGain();
    out.gain.value = Math.pow((o.volume == null ? 70 : o.volume) / 100, 2) * (drive ? 0.5 : 1.4);
    node.connect(cab).connect(mid).connect(out).connect(ctx.destination);
    // One guitar, both ears: an interface sends input 1 as the left channel only, so the two inputs are mixed
    // into one (mono) signal, which then plays in both ears
    const sp = ctx.createChannelSplitter(2);
    const mono = ctx.createGain();
    mono.channelCount = 1;
    mono.channelCountMode = 'explicit';
    mono.gain.value = mic.input === mic.raw ? 0.75 : 1;
    sp.connect(mono, 0);
    sp.connect(mono, 1);
    mono.connect(hp);
    mic.input.connect(sp);
    mic.mon = { first: sp, out };
  }

  // How loud each input of the device is right now (0-1), for the level meters: [input 1, input 2]
  function channelLevels() {
    if (!mic.on || !mic.chan) return [0, 0];
    return mic.chan.map((a) => {
      a.getFloatTimeDomainData(mic.chanBuf);
      let pk = 0;
      for (let i = 0; i < mic.chanBuf.length; i++) pk = Math.max(pk, Math.abs(mic.chanBuf[i]));
      return pk;
    });
  }

  // The pitch of a single note being played (for the tuner): { freq, clarity } or null. YIN method.
  function detectPitch() {
    if (!mic.on) return null;
    const a = mic.analyser, sr = a.context.sampleRate;
    if (!mic.tbuf || mic.tbuf.length !== a.fftSize) mic.tbuf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(mic.tbuf);
    const buf = mic.tbuf;
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    if (rms < 0.004) return null;
    const tauMin = Math.floor(sr / 1100), tauMax = Math.min(Math.floor(sr / 55), buf.length / 2 - 1);
    const Wn = Math.min(2048, buf.length - tauMax - 2);
    const off = buf.length - Wn - tauMax - 1; // the most recent sound
    const d = new Float32Array(tauMax + 1);
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < Wn; i++) { const x = buf[off + i] - buf[off + i + tau]; sum += x * x; }
      d[tau] = sum;
    }
    let run = 0, best = -1;
    const cm = new Float32Array(tauMax + 1);
    cm[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; cm[tau] = run ? (d[tau] * tau) / run : 1; }
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (cm[tau] < 0.15) { while (tau + 1 <= tauMax && cm[tau + 1] < cm[tau]) tau++; best = tau; break; }
    }
    if (best < 0) return null;
    const x0 = cm[best - 1], x1 = cm[best], x2 = best + 1 <= tauMax ? cm[best + 1] : x1;
    const shift = (x0 - x2) / (2 * (x0 - 2 * x1 + x2) || 1);
    return { freq: sr / (best + (isFinite(shift) ? Math.max(-1, Math.min(1, shift)) : 0)), clarity: 1 - x1, level: rms };
  }

  async function listDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput');
  }

  P.Input = {
    setMonitor,
    channelLevels,
    detectPitch,
    listDevices,
    startRecording,
    stopRecording,
    get recording() { return mic.rec ? (mic.analyser.context.currentTime - mic.rec.t0) : null; },
    init(handlers) {
      H = Object.assign(H, handlers);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', () => { for (const code of [...down.keys()]) onKeyUp({ code }); });
      // Only connect MIDI on its own if the browser already allows it, so nobody gets a surprise permission prompt.
      if (navigator.permissions && navigator.requestMIDIAccess) {
        navigator.permissions.query({ name: 'midi' }).then((p) => { if (p.state === 'granted') enableMidi(); }).catch(() => {});
      }
    },
    enableMidi,
    enableMic,
    disableMic,
    pollMic,
    mic,
    get octaveBase() { return octaveBase; },
  };
})();
