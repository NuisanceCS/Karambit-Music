// Export the current song as an MP4 video: a short title intro, then the falling notes on the full
// 88-key keyboard with the sheet music strip on top. Frames are drawn off-screen and encoded with
// WebCodecs (H.264 + AAC); the sound is rendered offline with the chosen instrument.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const $ = (id) => document.getElementById(id);

  const RES = { 720: [1280, 720], 1080: [1920, 1080], 1440: [2560, 1440], 2160: [3840, 2160] };
  // The picture's size: the resolution is its short side; wide (16:9), square, or tall (9:16, for phones)
  function dims(res, format) {
    const [w, h] = RES[res];
    return format === 'tall' ? [h, w] : format === 'square' ? [h, h] : [w, h];
  }
  const RES_NAME = { 720: '720p', 1080: '1080p', 1440: '1440p', 2160: '4K' };
  const HOLD = 1.4;        // seconds the title is fully shown, with the first notes waiting near the top
  const FADE = 0.6;        // then the title fades while the notes start to fall (HOLD + FADE = the 2 s intro)
  const LEAD = 0.8;        // the first note starts this far up the fall (0 = at the keys, 1 = at the very top)
  const END_HOLD = 2.0;    // after the last note: let it ring, with "Fin." above the keys
  const END_FADE = 1.0;    // ...and fade to black over the last second
  const BLACK_IN = 0.35;   // fade in from black at the very start
  const AUDIO_BPS = 192000;
  const APP_LINK = 'github.com/NuisanceCS/Karambit-Music'; // shown under the logo on the intro
  const UI_FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

  const opts = Object.assign(
    { res: 1080, fps: 30, intro: true, sheet: true, names: true, chords: false, lyrics: true, logo: true, sheetPct: 24, info: true, format: 'wide', fit: 'all' },
    JSON.parse(localStorage.getItem('keyfall.export') || '{}'),
  );
  const saveOpts = () => localStorage.setItem('keyfall.export', JSON.stringify(opts));
  // the sheet music / tab strip's share of the video's height, in % (it used to be small / medium / large)
  if (!(opts.sheetPct >= 10 && opts.sheetPct <= 40)) opts.sheetPct = { small: 14, medium: 19, large: 24 }[opts.sheetSize] || 24;
  delete opts.sheetSize;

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
  // pct: the strip's share of the video's height (its shorter side, so square and tall videos match)
  async function sheetStrip(W, H, s, pct) {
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
    const stripH = Math.round((Math.min(W, H) * pct) / 100);
    const scale = Math.min((stripH * 0.86) / inkH, 2.6 * s * Math.max(1, pct / 24));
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

  // Has this guitar song a tab to show: fret numbers for its notes, or a chord sheet?
  function hasTab(song, S) {
    if (!song) return false;
    if (song.chordList && song.chordList.length && (song.chordOnly || (S.gtr && S.gtr.view === 'chords'))) return true;
    return song.notes.some((n) => n.str != null);
  }

  async function makeFrames(cfg) {
    const { W, H, song, pl } = cfg;
    const s = Math.min(W, H) / 1080;
    const pct = cfg.sheetPct || 24;
    // a guitar song gets its tab (fret numbers on the strings, or the chord names) in the strip instead
    const tab = cfg.sheet && P.state.instrument === 'guitar' && P.state.gtr && hasTab(song, P.state)
      ? { stripH: Math.round((Math.min(W, H) * pct) / 100) } : null;
    if (tab) tab.scale = tab.stripH / P.TabStrip.naturalHeight(P.state);
    const strip = cfg.sheet && !tab ? await sheetStrip(W, H, s, pct) : null;
    const stripH = strip ? strip.stripH : tab ? tab.stripH : 0;
    const scene = new OffscreenCanvas(W, H - stripH);
    const sceneCtx = scene.getContext('2d');
    const base = new OffscreenCanvas(W, H);
    const baseCtx = base.getContext('2d');
    const out = new OffscreenCanvas(W, H);
    const g = out.getContext('2d');
    const logo = cfg.logo ? await loadPicture(cfg.logoSrc).catch(() => null) : null;

    // A clean copy of the song for drawing: every note in its hand's colour, none marked as played
    const notes = song.notes.map((n) => ({ ...n, hit: false, state: null }));
    const VS = {
      range: cfg.fit === 'song' ? songRange(song) : { lo: 21, hi: 108 }, tempo: pl.tempo, time: pl.tStart, mode: 'listen', waiting: false,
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
      if (tab) {
        // (the tab is drawn at its own size, then fills the strip's height)
        baseCtx.save();
        baseCtx.beginPath();
        baseCtx.rect(0, 0, W, stripH);
        baseCtx.clip();
        P.TabStrip.drawInto(baseCtx, VS, playheadX, tab.scale, W, stripH);
        baseCtx.restore();
        baseCtx.fillStyle = 'rgba(181,84,27,0.7)';
        baseCtx.fillRect(playheadX - 1.5 * s, Math.round(4 * s), 3 * s, stripH - Math.round(8 * s));
        baseCtx.fillStyle = '#262a35';
        baseCtx.fillRect(0, stripH - Math.max(1, Math.round(s)), W, Math.max(1, Math.round(s)));
      }
      P.Renderer.drawTo(sceneCtx, VS, v * 1000, { width: W, height: H - stripH, scale: s, textScale: 1.35, lyrics: cfg.lyrics, style: VS.instrument === 'guitar' ? null : cfg.style });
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
      const light = !VS.instrument && cfg.style && P.Video.isLightStyle(cfg.style);
      g2.shadowColor = light ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.75)';
      g2.shadowBlur = 8 * s;
      g2.font = `600 ${30 * s}px ${UI_FONT}`;
      let title = infoTitle;
      const maxW = W * 0.6;
      if (g2.measureText(title).width > maxW) {
        while (title.length > 1 && g2.measureText(title + '…').width > maxW) title = title.slice(0, -1);
        title = title.trimEnd() + '…';
      }
      g2.fillStyle = light ? '#1c1f27' : '#e8eaf0';
      g2.fillText(title, x, y);
      g2.font = `400 ${21 * s}px ${UI_FONT}`;
      g2.fillStyle = light ? '#4a5060' : '#a9b0c0';
      g2.fillText(bits.join(' · '), x, y + 42 * s);
      const credit = cfg.introText && cfg.introText.credit; // "Sheet music by …"
      if (credit) {
        g2.font = `italic 400 ${19 * s}px ${UI_FONT}`;
        g2.fillText(fit(g2, credit, maxW), x, y + 74 * s);
      }
      g2.restore();
    }

    // shorten a line of text with … to fit a width
    function fit(c, text, maxW) {
      if (c.measureText(text).width <= maxW) return text;
      while (text.length > 1 && c.measureText(text + '…').width > maxW) text = text.slice(0, -1);
      return text.trimEnd() + '…';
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
      const blockH = 22 * s + 22 * s + 110 * s + (I.subtitle ? 22 * s + 44 * s : 0) + (I.chips.length ? 40 * s + 2 * s + 34 * s + 46 * s : 0) + (I.credit ? 30 * s + 30 * s : 0);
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
        y += h;
      }
      if (I.credit) { // who made the sheet music, under everything else
        y += 30 * s;
        g.font = `italic 400 ${24 * s}px ${UI_FONT}`;
        g.fillStyle = '#9aa1b2';
        g.textAlign = 'center';
        g.textBaseline = 'top';
        g.fillText(fit(g, I.credit, W * 0.84), W / 2, y);
      }
      if (logo) {
        // the logo, with the name and (smaller, under it) where to get the app
        const ls = 64 * s, lx = 44 * s, ly = H - 36 * s - ls;
        g.save();
        g.beginPath();
        g.roundRect(lx, ly, ls, ls, 12 * s);
        g.clip();
        g.drawImage(logo, lx, ly, ls, ls);
        g.restore();
        g.textAlign = 'left';
        g.textBaseline = 'alphabetic';
        g.font = `600 ${34 * s}px ${UI_FONT}`;
        g.fillStyle = '#8b92a2';
        g.fillText('Karambit', lx + ls + 14 * s, ly + 32 * s);
        g.font = `400 ${18 * s}px ${UI_FONT}`;
        g.fillStyle = '#6f7688';
        g.fillText(APP_LINK, lx + ls + 15 * s, ly + 58 * s);
      }
      g.restore();
    }

    let heldFrame = false; // the title frames before the notes move are all the same
    return {
      W, H,
      reset() { heldFrame = false; P.Renderer.resetFx(); }, // (the style changed, or the preview jumped)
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
    const short = Math.min(W, H); // (a tall picture has as many pixels as the wide one)
    const level = short <= 720 ? (fps > 30 ? '20' : '1F') : short <= 1080 ? (fps > 30 ? '2A' : '28') : short <= 1440 ? (fps > 30 ? '33' : '32') : fps > 30 ? '34' : '33';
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
    const S = P.state, song = P.app.shownSong(); // (without any part hidden completely)
    const [W, H] = dims(cfg.res, cfg.format);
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
    const frames = await makeFrames({ ...cfg, W, H, song, pl, chordList: S.chords, logoSrc: logoSrc() });
    frames.reset();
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

  // the app's logo (a picture file next to the page)
  const logoSrc = () => 'img/logo.png';
  // (read as data, so drawing it never marks the video's canvas as holding an outside picture)
  async function loadPicture(src) {
    const r = await fetch(src);
    if (!r.ok) throw new Error("The logo couldn't be loaded.");
    return createImageBitmap(await r.blob());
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

  // The keys a song needs: its lowest and highest notes plus 3 keys either side (white keys at the edges)
  function songRange(song) {
    if (!song.notes.length) return { lo: 21, hi: 108 };
    let lo = Math.max(21, Math.min(...song.notes.map((n) => n.midi)) - 3);
    let hi = Math.min(108, Math.max(...song.notes.map((n) => n.midi)) + 3);
    if (P.isBlack(lo)) lo--;
    if (P.isBlack(hi)) hi++;
    return { lo, hi };
  }

  // How many bytes a second of this song's video really takes: encode a few 2-second stretches of it.
  // (Falling notes compress far better than a fixed bitrate suggests, and busy songs more than sparse ones.)
  const rateCache = new Map();
  async function measureRate(key, cfg) {
    if (rateCache.has(key)) return rateCache.get(key);
    const S = P.state, song = P.app.shownSong(); // (without any part hidden completely)
    const [W, H] = dims(cfg.res, cfg.format), fps = cfg.fps;
    const pl = plan(song, S.tempo, false);
    const vcfg = await pickVideoConfig(W, H, fps);
    const frames = await makeFrames({ ...cfg, intro: false, logo: false, W, H, song, pl, chordList: S.chords, logoSrc: '' });
    frames.reset();
    let bytes = 0, err = null;
    const enc = new VideoEncoder({ output: (c) => (bytes += c.byteLength), error: (e) => (err = e) });
    enc.configure(vcfg);
    const gop = fps * 2, spots = Math.min(W, H) > 1440 ? [0.35, 0.7] : [0.25, 0.5, 0.75];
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

  // Is this style's background light (so text on it should be dark)?
  function isLightStyle(st) {
    if (!st || st.bg === 'picture') return false;
    const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
    return (lum(st.bg1) + lum(st.bg === 'gradient' ? st.bg2 : st.bg1)) / 2 > 0.55;
  }

  P.Video = {
    hasTab,
    opts, saveOpts, RES, RES_NAME, AUDIO_BPS, HOLD, FADE, BLACK_IN,
    dims, plan, songTimeAt, songFacts, defaultTitle, makeFrames, exportVideo, measureRate, videoBitrate,
    logoSrc, download, safeName, fmtTime, fmtSize, isLightStyle,
    get busy() { return !!job; },
    cancel() { if (job) job.cancelled = true; },
  };
})();
