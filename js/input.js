// Ways to "hear" the player:
//   1. A MIDI keyboard / digital piano over USB or Bluetooth (Web MIDI, most accurate)
//   2. The microphone listening to an acoustic piano (listens for the notes the song expects next)
//   3. The computer keyboard (for trying things out without a piano)
(function () {
  const P = (window.PIANO = window.PIANO || {});
  let H = { noteOn() {}, noteOff() {}, midiStatus() {}, pedal() {} };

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
    else if (type === 0xb0 && d1 === 64) H.pedal(d2 >= 64); // the keyboard's sustain pedal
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
  // frequency bands the strike detector watches on their own
  const STRIKE_BANDS = [[80, 250], [250, 500], [500, 1000], [1000, 2000], [2000, 4000], [4000, 6000]];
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
    mic.onsetAt = -1; mic.strikeAt = -1; mic.loudOnsetAt = -1;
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
      for (let b = 0; b < nb; b++) mic.noise[b] = Math.max(1e-14, Math.pow(10, spec[b] / 10));
      mic.learnUntil = nowSec + 1.5;
    }
    // For the first 1.5 s just learn the room quickly; after that, learn slowly so notes don't count as noise.
    const warming = nowSec < mic.learnUntil;
    for (let b = 0; b < nb; b++) {
      const n = mic.noise[b];
      if (warming) { mic.noise[b] = Math.max(1e-14, n + (Math.pow(10, spec[b] / 10) - n) * 0.15); continue; }
      // Follows the room's usual flicker. A sound well above it (a note) raises it by at most 0.01 dB a
      // check, so a long ringing chord or the fading tail of a note doesn't count as room noise; and
      // when it's far below (20 dB), it comes down quickly in dB.
      if (!isFinite(spec[b])) continue;
      const p = Math.pow(10, spec[b] / 10);
      if (p > n * 4) mic.noise[b] = n * 1.0023;
      else if (p < n * 0.01) mic.noise[b] = Math.max(1e-14, n * Math.pow(p / n, 0.1));
      else mic.noise[b] = n + (p - n) * (p < n ? 0.03 : 0.004);
    }
    mic.warming = warming;
    if (warming) return;

    // Strike detectors: did the total sound (80 Hz - 6 kHz) in the last ~20 ms jump by 4 dB or more
    // compared with the quietest of the previous three checks (~75 ms)? Or did one band of it
    // jump by 6 dB? A soft note picked while loud chords ring barely moves the total, but its own
    // band (lows, low mids, mids, upper mids, highs) jumps clearly.
    mic.fast.getFloatFrequencyData(mic.fastSpec);
    {
      const fb = mic.fast.context.sampleRate / mic.fast.fftSize;
      const e = new Float64Array(STRIKE_BANDS.length + 1);
      for (let k = 0; k < STRIKE_BANDS.length; k++) {
        const [f0, f1] = STRIKE_BANDS[k];
        for (let b = Math.ceil(f0 / fb); b < f1 / fb; b++) e[k] += Math.pow(10, mic.fastSpec[b] / 10);
        e[STRIKE_BANDS.length] += e[k];
      }
      const total = e[STRIKE_BANDS.length];
      // each band's usual noise: follows it straight down, creeps up ~0.5 dB a second
      const fl = (mic.bandFloor = mic.bandFloor && mic.bandFloor.length === e.length ? mic.bandFloor : Float64Array.from(e));
      for (let k = 0; k < e.length; k++) fl[k] = e[k] < fl[k] ? e[k] : fl[k] * 1.002;
      const hist = (mic.energyHist = mic.energyHist || []);
      if (hist.length >= 3) {
        const jump = (k) => 10 * Math.log10((e[k] + 1e-30) / (Math.min(...hist.map((h) => h[k])) + 1e-30));
        mic.lastJump = jump(STRIKE_BANDS.length);
        // (a band only counts when it stands well above its own usual noise, so room rumble or hiss can't set it off)
        let bandHit = false;
        for (let k = 0; k < STRIKE_BANDS.length && !bandHit; k++) bandHit = e[k] > total * 0.05 && e[k] > mic.bandFloor[k] * 16 && jump(k) > 6;
        if (mic.lastJump > 4 || bandHit) {
          // (a strum's strings, or one note's lows building up after its highs, can set off a band again
          // soon after: that's still the same strike unless the whole sound jumped)
          if (nowSec - mic.onsetAt > 0.05 && (mic.lastJump > 4 || nowSec - mic.strikeAt > 0.2)) {
            mic.strikeAt = nowSec; // where this strike started (it can set the detectors off for a few checks)
          }
          mic.onsetAt = nowSec;
          if (mic.lastJump > 4) mic.loudOnsetAt = nowSec; // (the "any note" listener goes by these only)
        }
      }
      hist.push(e);
      if (hist.length > 3) hist.shift();
    }
    // a strike was just heard, and it isn't the one this note was last heard at
    const struck = (st) => (nowSec - mic.onsetAt < 0.15 || nowSec - mic.strikeAt < 0.2) && mic.strikeAt > st.lastHit;

    // The sound just before the latest strike: the quietest each frequency was over the last ~100 ms
    // (the analyser hears ~170 ms at once, so the latest checks already hold some of the new note).
    // Notes still ringing from before are in it; taking it away leaves what was just played.
    const hist = (mic.specHist = mic.specHist || []);
    // (a strike lasts a few checks; the sound before it is taken at its start)
    if (mic.strikeAt !== mic.preAt || !mic.pre || mic.pre.length !== nb) {
      mic.preAt = mic.strikeAt;
      const pre = (mic.pre = mic.pre && mic.pre.length === nb ? mic.pre : new Float64Array(nb));
      for (let b = 0; b < nb; b++) {
        let v = spec[b];
        for (let j = Math.max(0, hist.length - 4); j < hist.length; j++) if (hist[j][b] < v) v = hist[j][b];
        pre[b] = Math.pow(10, v / 10);
      }
    }
    const freshOk = nowSec - mic.strikeAt < 0.3;
    const wanted = new Set(targets);
    for (const m of mic.state.keys()) if (!wanted.has(m)) mic.state.delete(m);

    // How far note m stands above the room noise (dB): all its harmonics together, and its
    // fundamental alone. The fundamental is what tells a note apart from the note an octave
    // lower, whose overtones land on the same frequencies.
    // (fresh: only what got louder at the latest strike)
    const pow = (b, fresh) => { const p = Math.pow(10, spec[b] / 10); return fresh ? Math.max(0, p - mic.pre[b] * 1.12) : p; };
    const peak = (f, fresh) => {
      const c = Math.round(f / binHz);
      const span = Math.max(1, Math.round(c * (Math.pow(2, mic.leeway / 1200) - 1)));
      let p = 0, n = 0;
      for (let b = c - span; b <= c + span; b++) {
        if (b <= 0 || b >= nb) continue;
        p = Math.max(p, pow(b, fresh));
        n = Math.max(n, mic.noise[b]);
      }
      return [p, n];
    };
    // Power right now, averaged over a few bins around f (used for the gaps between harmonics).
    const level = (f, fresh) => {
      const c = Math.round(f / binHz);
      let p = 0, k = 0;
      for (let b = c - 1; b <= c + 1; b++) if (b > 0 && b < nb) { p += pow(b, fresh); k++; }
      return k ? p / k : 1e-30;
    };
    const score = (m, fresh) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      let sig = 0, noise = 0, gaps = 0, h1 = 1, h1Peak = 0;
      for (let i = 0; i < WEIGHTS.length; i++) {
        const f = f0 * (i + 1);
        if (f >= 6000) break;
        const [p, n] = peak(f, fresh);
        sig += WEIGHTS[i] * p;
        noise += WEIGHTS[i] * n;
        // the quieter of the two gaps either side of this harmonic (the other may hold a chord note)
        gaps += WEIGHTS[i] * Math.min(level(f - f0 / 2, fresh), level(f + f0 / 2, fresh));
        if (i === 0) { h1 = p / (n + 1e-30); h1Peak = p; }
      }
      const gap1 = Math.min(level(f0 / 2, fresh), level(f0 * 1.5, fresh));
      return {
        all: 10 * Math.log10((sig + 1e-30) / (noise + 1e-30)), // above the room's usual noise
        h1: 10 * Math.log10(h1),
        tone: 10 * Math.log10((sig + 1e-30) / (gaps + 1e-30)), // peaks stand above the gaps between them
        tone1: 10 * Math.log10((h1Peak + 1e-30) / (gap1 + 1e-30)),
        abs: 10 * Math.log10(sig + 1e-30),
        top: 10 * Math.log10(h1Peak + 1e-30), // loudness of the fundamental alone (dBFS)
      };
    };

    // Where the sound that's new since `pre` really peaks near note m (in semitones, to a fraction). Right
    // as a string is picked the analyser smears it (with ripples a note or so either side that can look
    // like peaks of their own), so the note beside it can seem to be there. Read at the fundamental, or
    // at the 2nd harmonic if that's too weak; m itself if neither has much new sound.
    const truePitch = (m, pre, over, only) => {
      for (const k of only ? [only] : [1, 2]) {
        const f = k * 440 * Math.pow(2, (m - 69) / 12);
        const b0 = Math.max(2, Math.floor((f * Math.pow(2, -1.5 / 12)) / binHz)), b1 = Math.min(nb - 2, Math.ceil((f * Math.pow(2, 1.5 / 12)) / binHz));
        const fr = (b) => Math.max(1e-30, Math.pow(10, spec[b] / 10) - pre[b] * over);
        let best = b0;
        for (let b = b0; b <= b1; b++) if (fr(b) > fr(best)) best = b;
        if (fr(best) < mic.noise[best] * 16) continue; // (not much of it here)
        const y0 = Math.log(fr(best - 1)), y1 = Math.log(fr(best)), y2 = Math.log(fr(best + 1));
        const den = y0 - 2 * y1 + y2, d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
        return 69 + 12 * Math.log2(((best + d) * binHz) / k / 440);
      }
      return only ? null : m;
    };
    const pitchSlack = Math.max(0.35, mic.leeway / 100); // (more than the tuning leeway off: the note beside it)

    // Is there a peak of its own at f (within the tuning leeway), rather than just the slope of a peak beside it?
    const ownPeak = (f) => {
      const r = Math.pow(2, mic.leeway / 1200);
      let b = Math.round(f / binHz);
      for (let x = Math.max(1, Math.floor(f / r / binHz)); x <= Math.min(nb - 1, Math.ceil((f * r) / binHz)); x++) if (spec[x] > spec[b]) b = x;
      return b > 1 && b < nb - 1 && spec[b] >= spec[b - 1] && spec[b] >= spec[b + 1];
    };
    // Louder than the notes a half step either side (rejects near-misses). Compared at each note's
    // exact frequency bin; at the very bottom neighbouring notes share a bin, so it can't tell.
    // The note is found where it actually rings (within the tuning leeway), and its neighbours are measured a
    // half step from there, so a string a little flat or sharp isn't beaten by the note next to it.
    const neighborOk = (m) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12), r = Math.pow(2, mic.leeway / 1200);
      let b = Math.round(f0 / binHz);
      for (let x = Math.max(1, Math.floor(f0 / r / binHz)); x <= Math.min(nb - 1, Math.ceil((f0 * r) / binHz)); x++) if (spec[x] > spec[b]) b = x;
      // a peak of its own: right as a note is picked, the analyser smears it over the pitches around it,
      // and a note a step away would only be sitting on that slope
      if (b > 1 && b < nb - 1 && (spec[b - 1] > spec[b] || spec[b + 1] > spec[b])) return false;
      const bl = Math.round(b / 1.059463), bh = Math.round(b * 1.059463);
      return bl === b || bh === b || (spec[b] > spec[bl] + 1 && spec[b] > spec[bh] + 1);
    };

    // Is this really the note an octave lower? Its 2nd harmonic is note m's fundamental, but it also
    // has its own fundamental (half m's pitch) and 3rd harmonic (1.5x), which note m doesn't.
    // Judged on what was just played when there was a strike, so a chord ringing on doesn't count.
    // A low string's fundamental takes ~0.1 s to build up, so when it's not clear yet: 'wait'.
    const octaveBelow = (m, fresh) => {
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      const h1 = peak(f0, fresh)[0];
      if (!(h1 > 0) || f0 / 2 < 65) return 'no'; // (nothing plays that low)
      // (when judging what was just played, a pitch counts only if most of it is new: a ringing string's
      // beating makes a little of it look new now and then)
      const lv = (f) => { const v = level(f, fresh); return fresh && v < 0.4 * level(f) ? 0 : v; };
      const l1 = lv(f0 / 2) / h1, l3 = lv(f0 * 1.5) / h1, l5 = lv(f0 * 2.5) / h1;
      const weak = f0 / 2 < Math.max(140, mic.weakBelow); // (small mics barely carry that low)
      // (each must be a peak of its own, not the slope of a note beside it)
      const p1 = ownPeak(f0 / 2), p3 = ownPeak(f0 * 1.5);
      // (a played note has next to nothing at those pitches. The 3rd harmonic must be there: every pick
      // knocks the guitar's body, which booms around 100 Hz, right where a lower note's fundamental
      // would be; a small mic may barely carry that fundamental, so then the 5th harmonic will do)
      if (p3 && ((l3 > 0.005 && p1 && l1 > 0.03) || (weak && l3 > 0.03 && l5 > 0.01))) return 'yes';
      return p3 && l3 > 0.002 ? 'wait' : 'no';
    };
    // A note ringing clearly right now (used to tell overtones of ringing notes from new notes)
    const sounding = (m) => { const s = score(m); return s.all > mic.threshold && s.h1 > mic.threshold - 6 && tonal(s); };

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
      //    (in a chord with the same note an octave lower, like E3 and E4 in an E chord, that note's
      //    overtones fill every gap, so then it's left to the other checks)
      let ok = s.abs > -90 && (tonal(s) || (wanted.has(m - 12) && s.h1 > mic.threshold));
      // 2. the note's harmonics together stand well above the room noise, and either just got
      //    louder or a key strike was just heard (a repeated note may not get much louder)
      const hit = struck(st);
      // (and not heard in the last 0.3 s: one pick's attack, or a strum's strings one after another,
      // can set the strike detectors off more than once)
      if (ok) ok = s.all > mic.threshold && (rise > 6 || rise1 > 8 || hit) && nowSec - st.lastHit > 0.3;
      // 3. its fundamental is there too. Its overtones alone could be a higher note
      //    (C3's overtones include C4 and G4). Laptop mics and small speakers carry low
      //    fundamentals weakly, so low notes get more leeway.
      if (ok) ok = s.h1 > mic.threshold - (m < 52 ? 14 : 6) && (rise1 > 4 || hit);
      // 4. louder than the notes a half step either side (rejects near-misses)
      //    Compared at each note's exact frequency bin; at the very bottom notes share a bin, so skip.
      if (ok) ok = neighborOk(m);
      // 5. right after a strike, judge on only what was just played: a note that was already ringing
      //    (from a chord, or the note before) and wasn't picked again drops out here
      if (ok && freshOk) {
        const fr = score(m, true);
        // (and what's new is a good part of what's there: a ringing string's own swell or beating isn't a pick)
        ok = (fr.all > mic.threshold - 4 && fr.h1 > mic.threshold - (m < 52 ? 18 : 10) && fr.all > s.all - 6 && fr.h1 > s.h1 - 7) ||
          (rise > 6 && rise1 > 6 && !hit);
        // (and the new sound peaks at this note's pitch, not at the note beside it)
        if (ok) ok = Math.abs(truePitch(m, mic.pre, 1.12) - m) <= pitchSlack;
      }
      // 6. not the note an octave lower (its overtones sit on this note's pitches), unless that's expected too
      if (ok && !wanted.has(m - 12)) {
        const oct = st.octAt === mic.strikeAt ? 'yes' : octaveBelow(m, freshOk);
        if (oct === 'yes') { ok = false; st.octAt = mic.strikeAt; } // (not for the rest of this strike)
        else if (oct === 'wait' && hit && nowSec - mic.strikeAt < 0.12) ok = false; // look again in a moment
      }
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
    // (bursts within 0.2 s of a strike count as part of it, unless it turned out to be just a click)
    // (only strikes the whole sound jumped at: one band alone jumps at room flicker now and then)
    if (mic.loudOnsetAt !== mic.lastOnset && (mic.loudOnsetAt - (mic.anyOnset || -9) > 0.2 || (mic.anyDone && !mic.anyFoundSome))) {
      mic.anyOnset = mic.loudOnsetAt;
      mic.anyDone = false;
      mic.anyPre = Float64Array.from(mic.pre);
    }
    const snap = hist.length >= 8 ? hist.shift() : new Float32Array(nb);
    snap.set(spec.subarray(0, nb));
    hist.push(snap);
    mic.lastOnset = mic.loudOnsetAt;
    if (!mic.anyDone && mic.anyOnset > 0 && nowSec - mic.anyOnset >= 0.12) {
      mic.anyDone = true;
      const lo = Math.max(36, range.lo), hi = Math.min(100, range.hi);
      const dbg = mic.debugOn ? [] : null;
      const notes = transcribe(spec, nb, binHz, mic.anyPre, mic.noise, lo, hi, mic.threshold, dbg);
      mic.anyFoundSome = notes.length > 0;
      if (dbg) { mic.anyDebug = dbg; (mic.anyLog = mic.anyLog || []).push({ at: +nowSec.toFixed(2), dbg }); if (mic.anyLog.length > 12) mic.anyLog.shift(); }
      if (mic.calib) { mic.calib(notes, notes.probe); return; } // calibrating: report, don't play
      // Low notes (below E3) can't be told from the note beside them this soon after a strike (the
      // analyser needs longer to resolve low pitches), so they're looked at again a little later.
      mic.anyLater = [];
      for (const n of notes) {
        if (n.m < 52) mic.anyLater.push({ m: n.m, at: nowSec + 0.13, onset: mic.anyOnset });
        else considerAny(n.m);
      }
    }
    if (mic.anyLater && mic.anyLater.length) {
      mic.anyLater = mic.anyLater.filter((x) => x.onset === mic.anyOnset); // (a new strike: dropped)
      for (const x of mic.anyLater.filter((x) => nowSec >= x.at)) considerAny(x.m);
      mic.anyLater = mic.anyLater.filter((x) => nowSec < x.at);
    }

    // A note the "any note" listener heard: show it (it's not an expected note), unless it's a leftover.
    function considerAny(m) {
      if (wanted.has(m) || mic.recent.has(m)) return; // expected notes are handled above
      // Overtones of a note that's ringing (an octave, an octave and a fifth, two octaves up) and
      // the note a half step from an expected note that's clearly the louder one are leftovers,
      // not new notes. (Each would count as a wrong note.)
      if ([12, 19, 24].some((d) => mic.recent.has(m - d) || (m - d >= 28 && sounding(m - d)))) return;
      // ...and an octave below a ringing note: every pick knocks the guitar's body, which booms low
      // (~100 Hz), and with the ringing note's own pitch as its "2nd harmonic" that looks like a note
      if (mic.recent.has(m + 12) || sounding(m + 12)) return;
      if ([-1, 1].some((d) => mic.recent.has(m + d) || (wanted.has(m + d) && sounding(m + d) && neighborOk(m + d)))) return;
      // the new sound peaks at this note's pitch, not at the note beside it
      const tp = truePitch(m, mic.anyPre, 1.26);
      if (Math.abs(tp - m) > pitchSlack) return;
      // a low note must show at least two of its first three harmonics, newly sounding and in tune (the
      // guitar body's boom at each pick is a single low peak)
      if (m < 52 && [1, 2, 3].filter((k) => { const x = truePitch(m, mic.anyPre, 1.26, k); return x != null && Math.abs(x - m) <= pitchSlack; }).length < 2) return;
      const shown = (mic.anyShown = mic.anyShown || new Map());
      if (nowSec - (shown.get(m) || -1) < 0.25) return;
      shown.set(m, nowSec);
      emit(m, 'mic-any');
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
