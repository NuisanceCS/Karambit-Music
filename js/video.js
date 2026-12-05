// Export the current song as an MP4 video: a short title intro, then the falling notes on the full
// 88-key keyboard with the sheet music strip on top. Frames are drawn off-screen and encoded with
// WebCodecs (H.264 + AAC); the sound is rendered offline with the chosen instrument.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const $ = (id) => document.getElementById(id);

  const RES = { 720: [1280, 720], 1080: [1920, 1080], 1440: [2560, 1440], 2160: [3840, 2160] };
  const RES_NAME = { 720: '720p', 1080: '1080p', 1440: '1440p', 2160: '4K' };
  const HOLD = 1.4;        // seconds the title is fully shown, with the first notes waiting near the top
  const FADE = 0.6;        // then the title fades while the notes start to fall (HOLD + FADE = the 2 s intro)
  const LEAD = 0.8;        // the first note starts this far up the fall (0 = at the keys, 1 = at the very top)
  const END_HOLD = 2.0;    // after the last note: let it ring, with "Fin." above the keys
  const END_FADE = 1.0;    // ...and fade to black over the last second
  const BLACK_IN = 0.35;   // fade in from black at the very start
  const AUDIO_BPS = 192000;
  const UI_FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

  const opts = Object.assign(
    { res: 1080, fps: 30, intro: true, sheet: true, names: true, chords: false, lyrics: true, logo: true, sheetSize: 'large', info: true },
    JSON.parse(localStorage.getItem('keyfall.export') || '{}'),
  );
  const saveOpts = () => localStorage.setItem('keyfall.export', JSON.stringify(opts));

  // Bits per second for the picture: about YouTube's recommended upload rates.
  const videoBitrate = (w, h, fps) => Math.round(w * h * fps * (fps > 30 ? 0.1 : 0.13));

  const fmtTime = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const fmtSize = (bytes) => {
    const mb = bytes / 1e6;
    return mb >= 1000 ? (mb / 1000).toFixed(1) + ' GB' : mb >= 10 ? Math.round(mb) + ' MB' : mb.toFixed(1) + ' MB';
  };

  // The video's timeline: video seconds -> song seconds.
  function plan(song, tempo, intro) {
    const visible = P.Renderer.visibleSeconds;
    const first = song.notes.length ? song.notes[0].start : 0;
    const hold = intro ? HOLD : 0;
    const tStart = first - LEAD * visible * tempo;
    const musicEnd = hold + (song.duration - tStart) / tempo;
    return { tStart, hold, tempo, end: song.duration, musicEnd, total: musicEnd + END_HOLD, first };
  }
  const songTimeAt = (pl, v) => Math.min(pl.end, pl.tStart + Math.max(0, v - pl.hold) * pl.tempo);

  // What the intro card says about the song.
  function songFacts(song, tempo) {
    const i = song.info || {};
    const chips = [];
    if (i.key) chips.push(i.key.replace(/\s*\(.*\)\s*$/, ''));
    if (i.time) chips.push(i.time);
    const bpm = song.tempoMap && song.tempoMap.length ? song.tempoMap[0].bpm : i.bpm;
    if (bpm) chips.push('♩ = ' + Math.round(bpm * tempo));
    chips.push(fmtTime(song.duration / tempo));
    return chips;
  }
  function defaultTitle(song) {
    const i = song.info || {};
    let t = song.title || 'Untitled';
    if (i.composer) t = t.replace(/\s*\([^)]*\)\s*$/, ''); // "Ode to Joy (Beethoven)" -> "Ode to Joy"
    return t;
  }

  function loadImage(markup) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
      img.onload = () => { resolve(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("The sheet music couldn't be drawn.")); };
      img.src = url;
    });
  }

  // The score, pre-drawn at video size in strips of up to 4096 px.
  // The sheet strip's share of the video's height
  const SHEET_SIZES = { small: 0.14, medium: 0.19, large: 0.24 };
  async function sheetStrip(W, H, s, size) {
    const snap = P.state.instrument === 'guitar' ? null : P.Sheet.snapshot();
    if (!snap || !snap.width || !snap.height) return null;
    const img = await loadImage(snap.markup);
    // Find the rows that actually have ink (the SVG's own box includes empty space)
    // (checked along the whole score, 4096 px at a time: a high passage anywhere must still fit)
    const probe = new OffscreenCanvas(Math.min(4096, Math.ceil(snap.width)), Math.ceil(snap.height));
    const pg = probe.getContext('2d', { willReadFrequently: true });
    let top = -1, bottom = -1;
    for (let x0 = 0; x0 < snap.width; x0 += 4096) {
      pg.clearRect(0, 0, probe.width, probe.height);
      pg.drawImage(img, -x0, 0, snap.width, snap.height);
      const px = pg.getImageData(0, 0, probe.width, probe.height).data;
      for (let y = 0; y < probe.height; y++) {
        if (top >= 0 && y >= top && y <= bottom) continue; // already known to have ink
        for (let x = 0, i = y * probe.width * 4; x < probe.width; x += 2, i += 8) {
          if (px[i + 3] > 60 && px[i] < 160) { if (top < 0 || y < top) top = y; if (y > bottom) bottom = y; break; }
        }
      }
    }
    if (top < 0) return null;
    const inkH = bottom - top + 1;
    const stripH = Math.round(H * (SHEET_SIZES[size] || SHEET_SIZES.large));
    const scale = Math.min((stripH * 0.86) / inkH, 2.6 * s);
    const yOff = (stripH - inkH * scale) / 2 - top * scale;
    const fullW = Math.ceil(snap.width * scale);
    const tiles = [];
    for (let x0 = 0; x0 < fullW; x0 += 4096) {
      const c = new OffscreenCanvas(Math.min(4096, fullW - x0), stripH);
      const g = c.getContext('2d');
      g.fillStyle = '#fbfaf7';
      g.fillRect(0, 0, c.width, c.height);
      g.setTransform(scale, 0, 0, scale, -x0, yOff);
      g.drawImage(img, 0, 0, snap.width, snap.height);
      tiles.push({ x0, c });
    }
    return { stripH, scale, tiles };
  }

  async function makeFrames(cfg) {
    const { W, H, song, pl } = cfg;
    const s = H / 1080;
    const strip = cfg.sheet ? await sheetStrip(W, H, s, cfg.sheetSize) : null;
    const stripH = strip ? strip.stripH : 0;
    const scene = new OffscreenCanvas(W, H - stripH);
    const sceneCtx = scene.getContext('2d');
    const base = new OffscreenCanvas(W, H);
    const baseCtx = base.getContext('2d');
    const out = new OffscreenCanvas(W, H);
    const g = out.getContext('2d');
    const logo = cfg.logo ? await loadImage(cfg.logoMarkup) : null;

    // A clean copy of the song for drawing: every note in its hand's colour, none marked as played
    const notes = song.notes.map((n) => ({ ...n, hit: false, state: null }));
    const VS = {
      range: { lo: 21, hi: 108 }, tempo: pl.tempo, time: pl.tStart, mode: 'listen', waiting: false,
      song: { ...song, notes }, currentStep: null,
      opts: { names: cfg.names, chords: cfg.chords, lyrics: true }, chords: cfg.chords ? cfg.chordList : null,
      keyFx: new Map(), held: new Map(), isActive: () => true, steps: [], stepIdx: 0, strumTimes: [],
    };
    // a guitar song is filmed on the fretboard, as set up in the app (tuning, capo, notes or chords view)
    if (P.state.instrument === 'guitar' && P.state.gtr) {
      Object.assign(VS, { instrument: 'guitar', gtr: { ...P.state.gtr }, range: { ...P.state.range } });
      Object.assign(VS.opts, { numerals: P.state.opts.numerals, glow: P.state.opts.glow, fit: P.state.opts.fit });
    }
    const playheadX = W * 0.3;

    function drawBase(t, v) {
      if (strip) {
        baseCtx.fillStyle = '#fbfaf7';
        baseCtx.fillRect(0, 0, W, stripH);
        const ts = Math.max(t, pl.first);
        const x = P.Sheet.xAt(ts), sx = P.Sheet.scrollAt(ts);
        let lineX = playheadX;
        if (x != null) {
          // the score scrolls smoothly; the line moves the small distance to the exact note
          const left = sx * strip.scale - playheadX;
          lineX = playheadX + (x - sx) * strip.scale;
          for (const tile of strip.tiles) {
            const dx = tile.x0 - left;
            if (dx + tile.c.width < 0 || dx > W) continue;
            baseCtx.drawImage(tile.c, Math.round(dx), 0);
          }
        }
        baseCtx.fillStyle = 'rgba(79,157,255,0.75)';
        baseCtx.fillRect(lineX - 1.5 * s, Math.round(4 * s), 3 * s, stripH - Math.round(8 * s));
        baseCtx.fillStyle = '#262a35';
        baseCtx.fillRect(0, stripH - Math.max(1, Math.round(s)), W, Math.max(1, Math.round(s)));
      }
      VS.time = t;
      P.Renderer.drawTo(sceneCtx, VS, v * 1000, { width: W, height: H - stripH, scale: s, textScale: 1.35, lyrics: cfg.lyrics });
      baseCtx.drawImage(scene, 0, stripH);
      if (cfg.info) drawInfo(t);
    }

    // The song's title and one line about it (tempo, key, time signature, length) in the top-left corner,
    // like the app shows it
    const I = song.info || {};
    const infoTitle = (cfg.introText && cfg.introText.title) || song.title || '';
    function bpmAt(t) {
      const map = song.tempoMap;
      if (!map || !map.length) return I.bpm || 0;
      let bpm = map[0].bpm;
      for (const m of map) { if (m.t <= Math.max(0, t) + 1e-6) bpm = m.bpm; else break; }
      return bpm;
    }
    function drawInfo(t) {
      const bits = [];
      if (I.composer && !infoTitle.includes(I.composer)) bits.push(I.composer);
      const bpm = bpmAt(t);
      if (bpm) bits.push((I.tempoText ? I.tempoText + ' ' : '') + '♩ = ' + Math.round(bpm * pl.tempo));
      if (I.key) bits.push(I.key.replace(/\s*\(.*\)\s*$/, ''));
      else if (cfg.musicKey) bits.push(cfg.musicKey.name);
      if (I.time) bits.push(I.time.replace(/\s*\(.*\)\s*$/, ''));
      bits.push(fmtTime(song.duration / pl.tempo));
      const x = 28 * s, y = stripH + 26 * s;
      const g2 = baseCtx;
      g2.save();
      g2.textAlign = 'left';
      g2.textBaseline = 'top';
      g2.shadowColor = 'rgba(0,0,0,0.75)';
      g2.shadowBlur = 8 * s;
      g2.font = `600 ${30 * s}px ${UI_FONT}`;
      let title = infoTitle;
      const maxW = W * 0.6;
      if (g2.measureText(title).width > maxW) {
        while (title.length > 1 && g2.measureText(title + '…').width > maxW) title = title.slice(0, -1);
        title = title.trimEnd() + '…';
      }
      g2.fillStyle = '#e8eaf0';
      g2.fillText(title, x, y);
      g2.font = `400 ${21 * s}px ${UI_FONT}`;
      g2.fillStyle = '#a9b0c0';
      g2.fillText(bits.join(' · '), x, y + 42 * s);
      g2.restore();
    }

    function chip(text, x, y, h) {
      g.font = `400 ${26 * s}px ${UI_FONT}`;
      const w = g.measureText(text).width + 44 * s;
      g.beginPath();
      g.roundRect(x, y, w, h, h / 2);
      g.fillStyle = 'rgba(20,23,31,0.7)';
      g.fill();
      g.lineWidth = Math.max(1, s);
      g.strokeStyle = '#39404f';
      g.stroke();
      g.fillStyle = '#d9dde6';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, x + w / 2, y + h / 2 + s);
      return w;
    }

    function drawIntro(a) {
      g.save();
      g.globalAlpha = a;
      g.filter = `blur(${Math.round(7 * s)}px)`;
      g.drawImage(base, 0, 0);
      g.filter = 'none';
      const rg = g.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.hypot(W, H) * 0.55);
      rg.addColorStop(0, 'rgba(18,20,27,0.72)');
      rg.addColorStop(1, 'rgba(8,9,13,0.93)');
      g.fillStyle = rg;
      g.fillRect(0, 0, W, H);

      const I = cfg.introText;
      const blockH = 22 * s + 22 * s + 110 * s + (I.subtitle ? 22 * s + 44 * s : 0) + (I.chips.length ? 40 * s + 2 * s + 34 * s + 46 * s : 0);
      let y = H / 2 - blockH / 2;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      if (I.kicker) {
        g.font = `500 ${22 * s}px ${UI_FONT}`;
        g.letterSpacing = `${7 * s}px`;
        g.fillStyle = '#7fb3ff';
        g.fillText(I.kicker.toUpperCase(), W / 2 + 3.5 * s, y);
        g.letterSpacing = '0px';
      }
      y += 44 * s;
      let size = 104 * s;
      g.font = `italic 600 ${size}px Georgia, "Times New Roman", serif`;
      const tw = g.measureText(I.title).width;
      if (tw > W * 0.84) { size *= (W * 0.84) / tw; g.font = `italic 600 ${size}px Georgia, "Times New Roman", serif`; }
      g.fillStyle = '#f3f4f7';
      g.textBaseline = 'alphabetic';
      g.fillText(I.title, W / 2, y + 110 * s * 0.5 + size * 0.36);
      y += 110 * s;
      g.textBaseline = 'top';
      if (I.subtitle) {
        y += 22 * s;
        g.font = `400 ${36 * s}px ${UI_FONT}`;
        g.fillStyle = '#b9bfcc';
        g.fillText(I.subtitle, W / 2, y);
        y += 44 * s;
      }
      if (I.chips.length) {
        y += 40 * s;
        const lg = g.createLinearGradient(W / 2 - 110 * s, 0, W / 2 + 110 * s, 0);
        lg.addColorStop(0, 'rgba(79,157,255,0)');
        lg.addColorStop(0.5, 'rgba(79,157,255,1)');
        lg.addColorStop(1, 'rgba(79,157,255,0)');
        g.fillStyle = lg;
        g.fillRect(W / 2 - 110 * s, y, 220 * s, 2 * s);
        y += 36 * s;
        const h = 46 * s, gap = 16 * s;
        g.font = `400 ${26 * s}px ${UI_FONT}`;
        const widths = I.chips.map((c) => g.measureText(c).width + 44 * s);
        let x = W / 2 - (widths.reduce((p, q) => p + q, 0) + gap * (widths.length - 1)) / 2;
        for (const c of I.chips) x += chip(c, x, y, h) + gap;
      }
      if (logo) {
        const ls = 34 * s, lx = 44 * s, ly = H - 36 * s - ls;
        g.drawImage(logo, lx, ly, ls, ls);
        g.font = `600 ${24 * s}px ${UI_FONT}`;
        g.fillStyle = '#8b92a2';
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText('Karambit', lx + ls + 12 * s, ly + ls / 2 + s);
      }
      g.restore();
    }

    let heldFrame = false; // the title frames before the notes move are all the same
    return {
      W, H,
      draw(v) {
        const still = cfg.intro && v < HOLD && v >= BLACK_IN;
        if (!(still && heldFrame)) {
          drawBase(songTimeAt(pl, v), v);
          g.globalAlpha = 1;
          g.filter = 'none';
          g.drawImage(base, 0, 0);
          if (cfg.intro && v < HOLD + FADE) {
            const f = v < HOLD ? 1 : 1 - (v - HOLD) / FADE;
            drawIntro(f * f * (3 - 2 * f)); // smooth fade
          }
          heldFrame = still;
        }
        // fades to and from black
        let black = 0;
        if (v < BLACK_IN) black = 1 - v / BLACK_IN;
        if (v > pl.total - END_FADE) black = Math.max(black, (v - (pl.total - END_FADE)) / END_FADE);
        if (black > 0) { // (never on a held title frame, so the darkening isn't applied twice)
          g.globalAlpha = Math.min(1, black);
          g.fillStyle = '#000';
          g.fillRect(0, 0, W, H);
          g.globalAlpha = 1;
        }
        return out;
      },
    };
  }

  // ---------------------------------------------------------------- encoding
  async function pickVideoConfig(W, H, fps) {
    const level = H <= 720 ? (fps > 30 ? '20' : '1F') : H <= 1080 ? (fps > 30 ? '2A' : '28') : H <= 1440 ? (fps > 30 ? '33' : '32') : fps > 30 ? '34' : '33';
    const bitrate = videoBitrate(W, H, fps);
    for (const profile of ['6400', '4D00', '4200']) {
      for (const bitrateMode of ['constant', 'variable']) {
        const c = { codec: 'avc1.' + profile + level, width: W, height: H, framerate: fps, bitrate, bitrateMode, latencyMode: 'quality', avc: { format: 'avc' } };
        try { if ((await VideoEncoder.isConfigSupported(c)).supported) return c; } catch (e) {}
      }
    }
    throw new Error('This computer can’t make H.264 video at ' + W + '×' + H + '.');
  }
  async function pickAudioConfig(sampleRate) {
    for (const [codec, name] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      const c = { codec, sampleRate, numberOfChannels: 2, bitrate: AUDIO_BPS };
      try { if ((await AudioEncoder.isConfigSupported(c)).supported) return { c, name }; } catch (e) {}
    }
    return null;
  }

  let job = null; // the export in progress: { cancelled }

  async function exportVideo(cfg, progress) {
    const me = (job = { cancelled: false });
    try { return await runExport(cfg, progress, me); } finally { if (job === me) job = null; }
  }
  async function runExport(cfg, progress, me) {
    const S = P.state, song = S.song;
    const [W, H] = RES[cfg.res];
    const fps = cfg.fps;
    const pl = plan(song, S.tempo, cfg.intro);
    const check = () => { if (me.cancelled) throw new Error('cancelled'); };

    progress(0, 'Getting ready…');
    const vcfg = await pickVideoConfig(W, H, fps);

    // 1. Sound
    progress(0.01, 'Recording the sound…');
    const durOf = (n) => (P.app && P.app.pedalDur ? P.app.pedalDur(n) : n.dur); // (with the sustain pedal, if it's on)
    const events = song.notes.map((n) => ({ midi: n.midi, vel: n.vel || 80, at: pl.hold + (n.start - pl.tStart) / pl.tempo, dur: durOf(n) / pl.tempo }));
    const buf = await P.Synth.renderOffline(events, pl.total, cfg.sound, END_FADE, (f) => progress(0.01 + 0.05 * f, 'Recording the sound…'));
    check();
    const acfg = await pickAudioConfig(buf.sampleRate);
    const mux = new P.Mp4Writer({ width: W, height: H, fps }, acfg ? { sampleRate: buf.sampleRate, channels: 2, codec: acfg.name } : null);
    if (acfg) {
      let err = null;
      const aenc = new AudioEncoder({ output: (c, m) => mux.addAudio(c, m), error: (e) => (err = e) });
      aenc.configure(acfg.c);
      const L = buf.getChannelData(0), R = buf.getChannelData(1), sr = buf.sampleRate;
      for (let i = 0; i < buf.length; i += 1024) {
        const n = Math.min(1024, buf.length - i);
        const data = new Float32Array(n * 2);
        data.set(L.subarray(i, i + n), 0);
        data.set(R.subarray(i, i + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i * 1e6) / sr), data });
        aenc.encode(ad);
        ad.close();
        if (aenc.encodeQueueSize > 20) await new Promise((r) => aenc.addEventListener('dequeue', r, { once: true }));
        if (err) throw err;
      }
      await aenc.flush();
      aenc.close();
      if (err) throw err;
    }
    check();

    // 2. Pictures
    progress(0.07, 'Drawing the video…');
    const frames = await makeFrames({ ...cfg, W, H, song, pl, chordList: S.chords, logoMarkup: logoMarkup() });
    let verr = null;
    const venc = new VideoEncoder({ output: (c, m) => mux.addVideo(c, m), error: (e) => (verr = e) });
    venc.configure(vcfg);
    const n = Math.ceil(pl.total * fps);
    const started = performance.now();
    for (let i = 0; i < n; i++) {
      check();
      if (verr) throw verr;
      const canvas = frames.draw(i / fps);
      const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      venc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
      vf.close();
      if (venc.encodeQueueSize > 4) await new Promise((r) => venc.addEventListener('dequeue', r, { once: true }));
      if (i % 8 === 0) {
        const el = (performance.now() - started) / 1000, f = (i + 1) / n;
        const left = f > 0.03 ? el / f - el : null;
        progress(0.07 + 0.9 * f, `Drawing the video… frame ${i + 1} of ${n}` + (left != null ? ` · about ${left < 60 ? Math.ceil(left) + ' s' : Math.ceil(left / 60) + ' min'} left` : ''));
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await venc.flush();
    venc.close();
    if (verr) throw verr;
    check();

    // 3. File
    progress(0.98, 'Saving…');
    const blob = mux.finish();
    return { blob, seconds: pl.total };
  }

  function logoMarkup() {
    const svg = document.querySelector('.brand svg').cloneNode(true);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('width', '96');
    svg.setAttribute('height', '96');
    return svg.outerHTML;
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  }
  const safeName = (t) => (t || 'Karambit video').replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Karambit video';

  // ---------------------------------------------------------------- dialog
  function seg(id, key, parse) {
    const el = $(id);
    const sync = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', parse(b.dataset.v) === opts[key]));
    el.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      opts[key] = parse(b.dataset.v);
      saveOpts();
      sync();
      updateEstimate();
    };
    sync();
  }

  // How many bytes a second of this song's video really takes: encode a few 2-second stretches of it.
  // (Falling notes compress far better than a fixed bitrate suggests, and busy songs more than sparse ones.)
  const rateCache = new Map();
  async function measureRate(key, cfg) {
    if (rateCache.has(key)) return rateCache.get(key);
    const S = P.state, song = S.song;
    const [W, H] = RES[cfg.res], fps = cfg.fps;
    const pl = plan(song, S.tempo, false);
    const vcfg = await pickVideoConfig(W, H, fps);
    const frames = await makeFrames({ ...cfg, intro: false, logo: false, W, H, song, pl, chordList: S.chords, logoMarkup: '' });
    let bytes = 0, err = null;
    const enc = new VideoEncoder({ output: (c) => (bytes += c.byteLength), error: (e) => (err = e) });
    enc.configure(vcfg);
    const gop = fps * 2, spots = H > 1440 ? [0.35, 0.7] : [0.25, 0.5, 0.75];
    let i = 0;
    for (const f of spots) {
      const v0 = BLACK_IN + f * (pl.musicEnd - BLACK_IN);
      for (let k = 0; k < gop; k++, i++) {
        const vf = new VideoFrame(frames.draw(v0 + k / fps), { timestamp: Math.round((i * 1e6) / fps) });
        enc.encode(vf, { keyFrame: k === 0 });
        vf.close();
        if (enc.encodeQueueSize > 4) await new Promise((r) => enc.addEventListener('dequeue', r, { once: true }));
        if (err) throw err;
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    await enc.flush();
    enc.close();
    const rate = bytes / (spots.length * 2);
    rateCache.set(key, rate);
    return rate;
  }

  let estSeq = 0;
  async function updateEstimate() {
    const S = P.state;
    if (!S.song) return;
    const pl = plan(S.song, S.tempo, opts.intro);
    const seq = ++estSeq;
    $('vxSize').textContent = 'working it out…';
    $('vxLen').innerHTML = `MP4 · ${RES_NAME[opts.res]} at ${opts.fps} fps · ${fmtTime(pl.total)} long` +
      `<br>${opts.intro ? '2 s intro + ' : ''}song at ${Math.round(S.tempo * 100)}% speed`;
    const sheet = opts.sheet && !$('vxSheet').disabled;
    const lyrics = opts.lyrics && !$('vxLyrics').disabled;
    const key = [S.song.title, S.song.notes.length, S.tempo, opts.res, opts.fps, sheet, opts.names, opts.chords, lyrics, opts.sheetSize, opts.info].join('|');
    await new Promise((r) => setTimeout(r, 150)); // let quick clicks settle first
    if (seq !== estSeq || job) return;
    try {
      const rate = await measureRate(key, { res: opts.res, fps: opts.fps, sheet, names: opts.names, chords: opts.chords, lyrics, sheetSize: opts.sheetSize, info: opts.info, musicKey: S.musicKey });
      if (seq !== estSeq) return;
      $('vxSize').textContent = 'about ' + fmtSize(rate * pl.total * 1.1 + (AUDIO_BPS / 8) * pl.total);
    } catch (e) {
      if (seq !== estSeq) return;
      const [W, H] = RES[opts.res];
      $('vxSize').textContent = 'up to ' + fmtSize(((videoBitrate(W, H, opts.fps) + AUDIO_BPS) * pl.total) / 8);
    }
  }

  // The sheet size row only matters when the video has sheet music
  const syncSheetSize = () => $('vxSheetSizeRow').classList.toggle('off', !$('vxSheet').checked || $('vxSheet').disabled);
  function open() {
    const S = P.state;
    if (!S.song) { P.app.showToast('Open a song first, then export it as a video.', 4000); return; }
    if (S.playing) P.app.togglePlay();
    const hasSheet = S.instrument !== 'guitar' && !!P.Sheet.snapshot();
    $('vxTitle').value = defaultTitle(S.song);
    const i = S.song.info || {};
    $('vxSubtitle').value = i.composer || i.arranger || '';
    const sel = $('vxSound');
    sel.innerHTML = '';
    for (const [k, name] of Object.entries(P.Synth.voices)) sel.add(new Option(name, k));
    sel.value = P.Synth.voice;
    for (const [id, key] of [['vxIntro', 'intro'], ['vxSheet', 'sheet'], ['vxNames', 'names'], ['vxChords', 'chords'], ['vxLyrics', 'lyrics'], ['vxLogo', 'logo'], ['vxInfo', 'info']]) {
      const el = $(id);
      el.checked = !!opts[key];
      el.onchange = () => { opts[key] = el.checked; saveOpts(); updateEstimate(); $('vxTitleRows').classList.toggle('off', !opts.intro); syncSheetSize(); };
    }
    const hasLyrics = !!(S.song.lyrics && S.song.lyrics.length);
    $('vxLyrics').disabled = !hasLyrics;
    if (!hasLyrics) $('vxLyrics').checked = false;
    $('vxSheet').disabled = !hasSheet;
    if (!hasSheet) $('vxSheet').checked = false;
    $('vxSheetNote').hidden = hasSheet;
    syncSheetSize();
    $('vxTitleRows').classList.toggle('off', !opts.intro);
    $('vxForm').hidden = false;
    $('vxWork').hidden = true;
    updateEstimate();
    $('videoDlg').hidden = false;
  }

  async function start() {
    const S = P.state;
    const cfg = {
      res: opts.res, fps: opts.fps, intro: opts.intro, logo: opts.intro && opts.logo,
      sheet: opts.sheet && !$('vxSheet').disabled, names: opts.names, chords: opts.chords,
      sheetSize: opts.sheetSize, info: opts.info, musicKey: S.musicKey,
      lyrics: opts.lyrics && !$('vxLyrics').disabled,
      sound: $('vxSound').value,
      introText: { kicker: 'Piano tutorial', title: $('vxTitle').value.trim() || defaultTitle(S.song), subtitle: $('vxSubtitle').value.trim(), chips: songFacts(S.song, S.tempo) },
    };
    $('vxForm').hidden = true;
    $('vxWork').hidden = false;
    const bar = $('vxBar'), msg = $('vxMsg');
    const progress = (f, text) => { bar.style.width = (f * 100).toFixed(1) + '%'; msg.textContent = text; };
    const t0 = performance.now();
    try {
      const { blob } = await exportVideo(cfg, progress);
      const name = safeName(cfg.introText.title) + '.mp4';
      download(blob, name);
      $('videoDlg').hidden = true;
      const took = Math.round((performance.now() - t0) / 1000);
      P.app.showToast(`Saved <b>${name.replace(/</g, '&lt;')}</b> (${fmtSize(blob.size)}) to your Downloads folder. It took ${took < 60 ? took + ' s' : fmtTime(took)}.`, 8000);
    } catch (e) {
      if (e.message !== 'cancelled') {
        console.error(e);
        P.app.showToast("The video couldn't be made: " + e.message, 9000);
      }
      $('videoDlg').hidden = true;
    } finally {
      job = null;
    }
  }

  function wire() {
    seg('vxRes', 'res', Number);
    seg('vxFps', 'fps', Number);
    seg('vxSheetSize', 'sheetSize', String);
    $('videoBtn').onclick = open;
    $('vxCancel').onclick = () => ($('videoDlg').hidden = true);
    $('vxGo').onclick = start;
    $('vxStop').onclick = () => { if (job) job.cancelled = true; };
  }

  P.Video = { open, exportVideo, plan, wire, _makeFrames: makeFrames }; // (_makeFrames: for previewing frames while testing)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
