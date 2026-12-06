// The video page: a live preview of the video as it will be exported, with its look (colours, notes, effects),
// what's on screen and the output settings beside it. The drawing and encoding are in video.js; the look is
// drawn by renderer.js (a "style"; Classic is the app's own look).
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const $ = (id) => document.getElementById(id);
  const V = () => P.Video;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ---------------------------------------------------------------- looks
  // Each look is a set of style values on top of Classic (see renderer.js)
  const PRESETS = {
    classic: { name: 'Classic', s: {} },
    neon: {
      name: 'Neon',
      s: { right: '#22e3ff', left: '#ff3fd2', melody: '#c4ff4d', bg: 'gradient', bg1: '#07021a', bg2: '#170b33', shape: 'pill', outline: false, noteGlow: 75, keyGlow: 170, sparks: 40, lanes: false, bars: false, keyShade: 35, vignette: true },
    },
    ember: {
      name: 'Ember',
      s: { right: '#ffb347', left: '#ff5a3c', melody: '#ffe9a8', bg: 'gradient', bg1: '#0d0604', bg2: '#2b0f07', shaded: true, outline: false, noteGlow: 40, keyGlow: 140, sparks: 85, lanes: false, keyShade: 35, vignette: true },
    },
    sea: {
      name: 'Deep sea',
      s: { right: '#4fe3c1', left: '#5b8cff', melody: '#e0a8ff', bg: 'gradient', bg1: '#03111a', bg2: '#0a3040', shaded: true, outline: false, noteGlow: 30, keyGlow: 120, sparks: 15, bars: false, vignette: true },
    },
    spectrum: {
      name: 'Spectrum',
      s: { colorMode: 'rainbow', bg: 'solid', bg1: '#0a0b0f', shaded: true, outline: false, noteGlow: 45, keyGlow: 130, sparks: 30, lanes: false, bars: false, keyShade: 35 },
    },
    paper: {
      name: 'Paper',
      s: { right: '#2f6fd6', left: '#e0702a', melody: '#8a4fd1', bg: 'solid', bg1: '#f3efe6', shape: 'square', keyGlow: 60 },
    },
    ivory: {
      name: 'Ivory',
      s: { colorMode: 'single', single: '#ece6d8', bg: 'solid', bg1: '#0d0d0f', shape: 'square', outline: false, noteGlow: 20, keyGlow: 80, lanes: false, bars: false, keyShade: 35, vignette: true },
    },
  };
  const presetStyle = (k) => Object.assign({}, P.Renderer.CLASSIC, PRESETS[k].s, { image: null });

  let style = null; // the look being edited: style values + { preset, picName, picId } (+ image, never saved)
  function loadStyle() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('karambit.videoStyle') || '{}'); } catch (e) {}
    if (saved.keys === 'dark' && saved.keyShade == null) saved.keyShade = 35; // (was a light / dark switch)
    delete saved.keys;
    style = Object.assign(presetStyle('classic'), { preset: 'classic' }, saved, { image: null });
    if (style.preset !== 'custom' && !PRESETS[style.preset]) style.preset = 'classic';
    if (!saved.melody && PRESETS[style.preset]) style.melody = presetStyle(style.preset).melody; // (saved before there was one)
    // (the looks' keys were darker once: a look still as it came takes its keys as they are now)
    if (PRESETS[style.preset] && style.keyShade > 35) style.keyShade = presetStyle(style.preset).keyShade;
  }
  const saveStyle = () => {
    const { image, ...plain } = style;
    localStorage.setItem('karambit.videoStyle', JSON.stringify(plain));
  };

  // A small picture of each look: its background, a few notes and the glow on the keys
  function swatch(k) {
    const s = presetStyle(k);
    const bg = s.bg === 'gradient' ? `linear-gradient(${s.bg1}, ${s.bg2})` : s.bg1;
    const cols = s.colorMode === 'rainbow' ? [P.Renderer.RAINBOW[40], P.Renderer.RAINBOW[62], P.Renderer.RAINBOW[84]]
      : s.colorMode === 'single' ? [s.single, s.single, s.single] : [s.left, s.right, s.right];
    const r = s.shape === 'pill' ? '6px' : s.shape === 'square' ? '1px' : '3px';
    const bars = [[16, 14, 22], [44, 6, 30], [70, 20, 16]].map(([x, y, h], i) =>
      `<i style="left:${x}%;top:${y}px;height:${h}px;background:${cols[i]};border-radius:${r};${s.noteGlow ? `box-shadow:0 0 ${Math.round(s.noteGlow / 9)}px ${cols[i]};` : ''}"></i>`).join('');
    const keys = `<b style="background:${P.Renderer.keyColors(s.keyShade, s.keyWhite, s.keyBlack).white}"></b>`;
    return `<span class="vs-sw" style="background:${bg}">${bars}${keys}</span>`;
  }
  function renderPresets() {
    $('vsPresets').innerHTML = Object.keys(PRESETS).map((k) =>
      `<button class="vs-preset${style.preset === k ? ' on' : ''}" data-preset="${k}">${swatch(k)}<span>${esc(PRESETS[k].name)}</span></button>`).join('');
    $('vsLookName').textContent = style.preset === 'custom' ? 'Your own' : '';
  }

  // ---------------------------------------------------------------- style controls
  const SEGS = [['vsColorMode', 'colorMode'], ['vsBg', 'bg'], ['vsShape', 'shape'], ['vsKeyType', 'keyType']];
  const COLS = [['vsRight', 'right'], ['vsLeft', 'left'], ['vsMelody', 'melody'], ['vsSingle', 'single'], ['vsBg1', 'bg1'], ['vsBg2', 'bg2'], ['vsKeyWhite', 'keyWhite'], ['vsKeyBlack', 'keyBlack']];
  // The old piano's own key colours: picking it (or leaving it) brings them (or the usual ones) along, unless
  // the keys were given colours of their own
  const KEYS_USUAL = { keyWhite: '#f4f4f1', keyBlack: '#1a1c22' }, KEYS_OLD = { keyWhite: '#efe4c6', keyBlack: '#2a1d15' };
  const sameKeys = (a, b) => a.keyWhite.toLowerCase() === b.keyWhite.toLowerCase() && a.keyBlack.toLowerCase() === b.keyBlack.toLowerCase();
  const SLIDERS = [['vsNoteGlow', 'noteGlow'], ['vsKeyGlow', 'keyGlow'], ['vsSparks', 'sparks'], ['vsKeyShade', 'keyShade'], ['vsDim', 'dim']];
  const CHECKS = [['vsShaded', 'shaded'], ['vsOutline', 'outline'], ['vsLanes', 'lanes'], ['vsBars', 'bars'], ['vsVignette', 'vignette']];

  function syncStyleUI() {
    for (const [id, key] of SEGS) $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === style[key]));
    for (const [id, key] of COLS) $(id).value = style[key];
    for (const [id, key] of SLIDERS) {
      $(id).value = style[key];
      $(id).nextElementSibling.textContent = style[key] + '%';
      fillRange($(id));
    }
    for (const [id, key] of CHECKS) $(id).checked = !!style[key];
    // only the colour pickers that count for the chosen kind of colouring and background
    for (const el of $('vsColorSec').querySelectorAll('[class*="vs-if-"]')) {
      const want = [...el.classList].filter((c) => c.startsWith('vs-if-')).map((c) => c.slice(6));
      el.hidden = !want.some((w) => w === style.colorMode || w === style.bg);
    }
    const mel = !!(P.state.song && P.state.song.melodies && P.state.instrument === 'piano');
    for (const el of $('vsColorSec').querySelectorAll('.vs-mel')) if (!mel) el.hidden = true;
    $('vsBg1Lbl').textContent = style.bg === 'gradient' ? 'Top' : 'Colour';
    $('vsPicName').textContent = style.picName ? style.picName : 'None yet';
    renderPresets();
  }
  // a style control was changed by hand: the look is now the user's own
  function changed(patch) {
    Object.assign(style, patch, { preset: 'custom' });
    saveStyle();
    syncStyleUI();
    redraw();
    estimateSoon();
  }
  const fillRange = (el) => el.style.setProperty('--fill', ((el.value - el.min) / (el.max - el.min)) * 100 + '%');

  // The background picture is kept in its own small database (too big for the settings)
  let picDbP = null;
  function picDb() {
    if (!picDbP) {
      picDbP = new Promise((resolve, reject) => {
        const req = indexedDB.open('karambit-video', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('files');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return picDbP;
  }
  async function picStore(mode, fn) {
    const d = await picDb();
    return new Promise((resolve, reject) => {
      const t = d.transaction('files', mode);
      const r = fn(t.objectStore('files'));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = () => reject(t.error);
    });
  }
  async function bitmapOf(blob) {
    const probe = await createImageBitmap(blob);
    const k = Math.min(1, 3840 / Math.max(probe.width, probe.height)); // big enough for a 4K video
    if (k >= 1) return probe;
    probe.close();
    return createImageBitmap(blob, { resizeWidth: Math.round(probe.width * k), resizeHeight: Math.round(probe.height * k), resizeQuality: 'high' });
  }
  async function loadPicture() {
    if (style.image || !style.picId) return;
    try {
      const blob = await picStore('readonly', (st) => st.get('background'));
      if (blob) { style.image = await bitmapOf(blob); redraw(); }
    } catch (e) { console.warn('background picture', e); }
  }
  async function pickPicture(file) {
    try {
      const bmp = await bitmapOf(file);
      await picStore('readwrite', (st) => st.put(file, 'background'));
      if (style.image && style.image.close) style.image.close();
      style.image = bmp;
      changed({ bg: 'picture', picName: file.name, picId: Date.now() });
    } catch (e) {
      console.error(e);
      P.app.showToast("That picture couldn't be opened. Try a JPG or PNG.", 5000);
    }
  }

  // ---------------------------------------------------------------- credits
  // Who made the sheet music (or tab), kept per song, and a description for under the video that credits them,
  // the composer, the recorded piano when it's used (its licence asks for credit) and Karambit.
  const APP_CREDIT = 'Made with Karambit, a piano and guitar practice app: https://github.com/NuisanceCS/Karambit-Music';
  const GRAND_CREDIT = 'Salamander Grand Piano by Alexander Holm (CC BY 3.0)';
  // the recorded guitars (samples/GUITAR-SOURCES.txt)
  const GUITAR_CREDIT = {
    acoustic: 'Guitar sound: University of Iowa Electronic Music Studios, via tonejs-instruments (CC BY 3.0)',
    nylon: 'Guitar sound: "ClassicalGuitar-multisampled" by quartertone (CC BY 4.0), via tonejs-instruments',
    electric: 'Guitar sound: Karoryfer Samples, via tonejs-instruments (CC BY 3.0)',
    metal: 'Guitar sound: Karoryfer Samples, via tonejs-instruments (CC BY 3.0), through Karambit\'s amp',
  };
  const LICENSES = {
    'All rights reserved': ['All rights reserved', 'The person who made it keeps all rights. Best to ask them before you post a video of it.', true],
    'CC BY': ['Creative Commons Attribution (CC BY)', 'You may share it as long as you credit them: the description below does that.'],
    'CC BY-SA': ['Creative Commons Attribution-ShareAlike (CC BY-SA)', 'Credit them, and share what you make from it under the same licence.'],
    'CC BY-NC': ['Creative Commons Attribution-NonCommercial (CC BY-NC)', 'Credit them, and no commercial use: a video that earns money may not count.', true],
    'CC BY-NC-SA': ['Creative Commons Attribution-NonCommercial-ShareAlike (CC BY-NC-SA)', 'Credit them, no commercial use, and share under the same licence.', true],
    'CC BY-ND': ['Creative Commons Attribution-NoDerivatives (CC BY-ND)', 'No changed versions: a video made from it may count as one, so check with them.', true],
    'CC BY-NC-ND': ['Creative Commons Attribution-NonCommercial-NoDerivatives (CC BY-NC-ND)', 'No commercial use and no changed versions: best to ask them first.', true],
    CC0: ['CC0 (no rights reserved)', "No credit needed, but it's kind to give one."],
    'Public domain': ['Public domain', "No credit needed, but it's kind to give one."],
  };
  const allCredits = () => { try { return JSON.parse(localStorage.getItem('karambit.credits') || '{}'); } catch (e) { return {}; } };
  const creditKey = () => P.state.songKey || 'song:' + (P.state.song.title || '');
  function saveCredit() {
    const all = allCredits();
    all[creditKey()] = { by: $('vsBy').value.trim(), link: $('vsLink').value.trim(), license: $('vsLicense').value, composer: $('vsComposer').value.trim(), show: $('vsCreditShow').checked };
    localStorage.setItem('karambit.credits', JSON.stringify(all));
  }
  // The name in a MuseScore link like musescore.com/somename/scores/123 (links like /user/123/… only have a number)
  function nameFromLink(url) {
    const m = /musescore\.com\/([^/?#]+)\/scores\//i.exec(url || '');
    try { return m && m[1].toLowerCase() !== 'user' ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; }
  }
  const gtrSong = () => P.state.instrument === 'guitar';
  function fillCredits() {
    const S = P.state, i = S.song.info || {}, saved = allCredits()[creditKey()] || {};
    $('vsByLbl').textContent = gtrSong() ? 'Tab by' : 'Sheet music by';
    $('vsBy').value = saved.by != null ? saved.by : i.arranger || '';
    $('vsLink').value = saved.link || '';
    $('vsLicense').value = saved.license || '';
    $('vsComposer').value = saved.composer != null ? saved.composer : i.composer || '';
    $('vsCreditShow').checked = saved.show !== false;
    // what the file says about itself, if anything, to help fill these in
    const says = [];
    if (i.rights) says.push(`its copyright line says “${i.rights}”`);
    if (i.arranger && i.arranger !== $('vsBy').value) says.push(`its arranger is “${i.arranger}”`);
    $('vsFileSays').hidden = !says.length;
    $('vsFileSays').textContent = says.length ? 'From the file: ' + says.join(', and ') + '.' : '';
    syncCredits();
  }
  // "Sheet music by …" for the video, when it's turned on and filled in
  function creditLine() {
    const by = $('vsBy').value.trim();
    return by && $('vsCreditShow').checked ? (gtrSong() ? 'Tab by ' : 'Sheet music by ') + by : '';
  }
  function description() {
    const S = P.state, i = S.song.info || {};
    const title = $('vxTitle').value.trim() || V().defaultTitle(S.song);
    const by = $('vsBy').value.trim(), link = $('vsLink').value.trim(), lic = LICENSES[$('vsLicense').value];
    const composer = $('vsComposer').value.trim(), what = gtrSong() ? 'Tab' : 'Sheet music';
    const L = [`${title} (${gtrSong() ? 'guitar' : 'piano'} tutorial)`];
    if (composer) L.push('Music by ' + composer);
    if (i.lyricist) L.push('Words by ' + i.lyricist);
    if (Math.abs(S.tempo - 1) > 0.001) L.push(`Played at ${Math.round(S.tempo * 100)}% speed`);
    L.push('', 'Credits');
    if (by) L.push(`${what}: ${by}`);
    if (link) L.push((by ? '' : what + ': ') + link);
    if (lic && (by || link)) L.push(`${what} licence: ${lic[0]}`);
    if ($('vxSound').value === 'grand') L.push('Piano sound: ' + GRAND_CREDIT);
    if (GUITAR_CREDIT[$('vxSound').value]) L.push(GUITAR_CREDIT[$('vxSound').value]);
    L.push(APP_CREDIT);
    return L.join('\n');
  }
  function syncCredits() {
    const lic = LICENSES[$('vsLicense').value];
    $('vsLicenseNote').hidden = !lic;
    $('vsLicenseNote').textContent = lic ? lic[1] : '';
    $('vsLicenseNote').classList.toggle('warn', !!(lic && lic[2]));
    $('vsCreditShow').closest('label').classList.toggle('off', !$('vsBy').value.trim());
    $('vsDesc').value = description();
  }
  let lastCredit = '';
  function creditChanged() {
    saveCredit();
    syncCredits();
    const c = creditLine();
    if (c !== lastCredit) { lastCredit = c; rebuildSoon(400); } // (it's drawn on the intro and in the corner)
  }

  // ---------------------------------------------------------------- the preview
  let frames = null, pl = null, v = 0, playing = false, raf = 0, last = 0, buildSeq = 0, firstBuild = true;
  let prevVoice = null; // the app's own sound while the preview plays another
  const ctx2d = () => $('vsCanvas').getContext('2d');
  const isOpen = () => !$('videoStudio').hidden;
  const opts = () => V().opts;

  function introText() {
    const S = P.state;
    return { kicker: S.instrument === 'guitar' ? 'Guitar tutorial' : 'Piano tutorial', title: $('vxTitle').value.trim() || V().defaultTitle(S.song), subtitle: $('vxSubtitle').value.trim(), chips: V().songFacts(S.song, S.tempo), credit: creditLine() };
  }
  // Everything the video is made from, as set on this page
  function cfgNow() {
    const S = P.state, o = opts();
    return {
      res: o.res, fps: o.fps, intro: o.intro, logo: o.intro && o.logo,
      sheet: o.sheet && !$('vxSheet').disabled, names: o.names, chords: o.chords,
      sheetPct: o.sheetPct, info: o.info, musicKey: S.musicKey,
      lyrics: o.lyrics && !$('vxLyrics').disabled, format: o.format, fit: o.fit,
      style, sound: $('vxSound').value, introText: introText(),
    };
  }

  // The preview's size: the video's shape, as big as fits, drawn at up to 720 lines
  function previewSize() {
    const box = $('vsFrame').getBoundingClientRect();
    const [fw, fh] = V().dims(1080, opts().format);
    const ar = fw / fh;
    let cw = box.width, ch = cw / ar;
    if (ch > box.height) { ch = box.height; cw = ch * ar; }
    const dpr = window.devicePixelRatio || 1;
    let W = Math.round(cw * dpr), H = Math.round(ch * dpr);
    const k = Math.min(1, 720 / Math.min(W, H));
    W = Math.round(W * k); H = Math.round(H * k);
    return { cw: Math.floor(cw), ch: Math.floor(ch), W, H };
  }

  // Make the frames again (the shape, the sheet music, what's shown or the title changed)
  async function build() {
    const S = P.state;
    if (!isOpen() || !S.song) return;
    const seq = ++buildSeq;
    const sz = previewSize();
    if (sz.W < 40 || sz.H < 40) return;
    const slow = setTimeout(() => { if (seq === buildSeq) $('vsLoading').hidden = false; }, 200);
    try {
      const plan = V().plan(S.song, S.tempo, opts().intro);
      const f = await V().makeFrames({ ...cfgNow(), W: sz.W, H: sz.H, song: P.app.shownSong(), pl: plan, chordList: S.chords, logoSrc: V().logoSrc() });
      if (seq !== buildSeq) return;
      frames = f;
      pl = plan;
      const cv = $('vsCanvas');
      cv.width = sz.W; cv.height = sz.H;
      cv.style.width = sz.cw + 'px'; cv.style.height = sz.ch + 'px';
      if (firstBuild) { v = startSpot(); firstBuild = false; }
      v = Math.max(0, Math.min(v, pl.total));
      syncSeek();
      if (!playing) still();
    } catch (e) {
      console.error(e);
      P.app.showToast("The preview couldn't be drawn: " + esc(e.message), 6000);
    } finally {
      clearTimeout(slow);
      if (seq === buildSeq) $('vsLoading').hidden = true;
    }
  }
  let buildTimer = 0;
  const rebuildSoon = (ms = 250) => { clearTimeout(buildTimer); buildTimer = setTimeout(build, ms); };

  // Where the preview opens: a fifth of the way into the music, with plenty of notes on screen
  function startSpot() {
    const S = P.state, song = P.app.shownSong(); // (without any part hidden completely)
    const tSong = Math.max(pl.first + 0.6 * pl.tempo, pl.first + 0.2 * (song.duration - pl.first));
    return Math.min(pl.musicEnd, pl.hold + (tSong - pl.tStart) / pl.tempo);
  }

  const paint = (c) => ctx2d().drawImage(c, 0, 0);
  // One still frame, with the half-second before it drawn first so the glows and sparks are as they'd be
  function still() {
    if (!frames) return;
    frames.reset();
    for (let k = 15; k >= 1; k--) { const t = v - k / 30; if (t > 0) frames.draw(t); }
    paint(frames.draw(v));
  }
  let redrawQueued = false;
  function redraw() {
    if (playing || redrawQueued) return; // (a playing preview shows every change on its next frame)
    redrawQueued = true;
    requestAnimationFrame(() => { redrawQueued = false; if (isOpen()) still(); });
  }

  function syncSeek() {
    if (!pl) return;
    $('vsSeek').value = Math.round((v / pl.total) * 1000);
    fillRange($('vsSeek'));
    $('vsTime').textContent = V().fmtTime(v) + ' / ' + V().fmtTime(pl.total);
  }
  const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
  const PAUSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';
  const SOUND_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
  const MUTED_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 5 6M21 9l-5 6"/></svg>';
  function syncButtons() {
    $('vsPlay').innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
    $('vsPlay').title = (playing ? 'Pause' : 'Play') + ' the preview (Space)';
    const snd = opts().previewSound !== false;
    $('vsMute').innerHTML = snd ? SOUND_SVG : MUTED_SVG;
    $('vsMute').classList.toggle('off', !snd);
    $('vsMute').title = snd ? 'The preview plays with sound (click to mute)' : 'The preview is silent (click for sound)';
  }

  // The notes that start between two moments of the video, played on the chosen sound
  function playNotes(v0, v1) {
    const t0 = V().songTimeAt(pl, v0), t1 = V().songTimeAt(pl, v1);
    if (!(t1 > t0)) return;
    const notes = P.state.song.notes;
    let lo = 0, hi = notes.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (notes[m].start <= t0) lo = m + 1; else hi = m; }
    const durOf = (n) => (P.app && P.app.pedalDur ? P.app.pedalDur(n) : n.dur);
    for (let i = lo; i < notes.length && notes[i].start <= t1; i++) {
      const n = notes[i];
      P.Synth.play(n.midi, durOf(n) / pl.tempo, n.vel || 80);
    }
  }
  async function useVoice() {
    const want = $('vxSound').value;
    if (P.Synth.voice === want) return;
    if (prevVoice == null) prevVoice = P.Synth.voice;
    await P.Synth.setVoice(want);
  }
  function restoreVoice() {
    if (prevVoice != null && P.Synth.voice !== prevVoice) P.Synth.setVoice(prevVoice);
    prevVoice = null;
  }

  async function play() {
    if (!frames || playing) return;
    if (v >= pl.total - 0.05) v = 0;
    playing = true;
    syncButtons();
    if (opts().previewSound !== false) { P.Synth.ensure(); await useVoice(); }
    if (!playing) return;
    frames.reset();
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(raf);
    P.Synth.stopAll();
    syncButtons();
    if (estPending) estimateSoon(400);
  }
  function tick(now) {
    if (!playing || !isOpen()) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    const v0 = v;
    v = Math.min(pl.total, v + dt);
    if (opts().previewSound !== false) playNotes(v0, v);
    paint(frames.draw(v));
    syncSeek();
    if (v >= pl.total) { pause(); return; }
    raf = requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- size estimate
  let estTimer = 0, estSeq = 0, estPending = false;
  function lenText() {
    const S = P.state, o = opts();
    if (!S.song) return;
    const plan = V().plan(S.song, S.tempo, o.intro);
    const [W, H] = V().dims(o.res, o.format);
    $('vxLen').textContent = `MP4 · ${W}×${H} · ${o.fps} fps · ${V().fmtTime(plan.total)} long`;
  }
  function estimateSoon(ms = 900) {
    lenText();
    $('vxSize').textContent = '…';
    clearTimeout(estTimer);
    estTimer = setTimeout(estimate, ms);
  }
  async function estimate() {
    const S = P.state, o = opts();
    if (!isOpen() || !S.song) return;
    if (playing || V().busy) { estPending = true; return; } // (measuring takes a moment: not while the preview plays)
    estPending = false;
    const seq = ++estSeq;
    const cfg = cfgNow();
    const { image, ...plain } = style;
    const key = JSON.stringify([S.song.title, S.song.notes.length, S.tempo, o.res, o.fps, o.format, o.fit, cfg.sheet, o.names, o.chords, cfg.lyrics, o.sheetPct, o.info, plain]);
    const plan = V().plan(S.song, S.tempo, o.intro);
    try {
      const rate = await V().measureRate(key, { ...cfg, style: { ...style } });
      if (seq !== estSeq) return;
      $('vxSize').textContent = 'about ' + V().fmtSize(rate * plan.total * 1.1 + (V().AUDIO_BPS / 8) * plan.total);
    } catch (e) {
      if (seq !== estSeq) return;
      const [W, H] = V().dims(o.res, o.format);
      $('vxSize').textContent = 'up to ' + V().fmtSize(((V().videoBitrate(W, H, o.fps) + V().AUDIO_BPS) * plan.total) / 8);
    }
    if (!playing) still(); // (measuring drew frames of its own, with its own sparks)
  }

  // ---------------------------------------------------------------- page
  function syncRows() {
    const o = opts();
    $('vxTitleRows').classList.toggle('off', !o.intro);
    $('vxSheetSizeRow').classList.toggle('off', !$('vxSheet').checked || $('vxSheet').disabled);
    $('vxLogo').closest('label').classList.toggle('off', !o.intro);
  }
  function seg(id, key, parse, after) {
    const el = $(id);
    const sync = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', parse(b.dataset.v) === opts()[key]));
    el.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      opts()[key] = parse(b.dataset.v);
      V().saveOpts();
      sync();
      if (after) after();
      estimateSoon();
    };
    sync();
  }

  function open() {
    const S = P.state;
    if (!S.song) { P.app.showToast('Open a song first, then make a video of it.', 4000); return; }
    if (S.playing) P.app.togglePlay();
    if (!style) loadStyle();
    const o = opts();
    const gtr = S.instrument === 'guitar';
    // (a guitar song shows its tab in the strip: fret numbers, or the chord names of a chord sheet)
    const hasSheet = gtr ? V().hasTab(S.song, S) : !!P.Sheet.snapshot();
    $('vsSong').textContent = S.song.title || '';
    $('vxTitle').value = V().defaultTitle(S.song);
    const i = S.song.info || {};
    $('vxSubtitle').value = i.composer || i.arranger || '';
    const sel = $('vxSound');
    sel.innerHTML = '';
    for (const [k, name] of Object.entries(P.Synth.voices)) sel.add(new Option(name, k));
    sel.value = P.Synth.voice;
    fillCredits();
    lastCredit = creditLine();
    for (const [id, key] of [['vxIntro', 'intro'], ['vxSheet', 'sheet'], ['vxNames', 'names'], ['vxChords', 'chords'], ['vxLyrics', 'lyrics'], ['vxLogo', 'logo'], ['vxInfo', 'info']]) {
      const el = $(id);
      el.checked = !!o[key];
      el.onchange = () => { o[key] = el.checked; V().saveOpts(); syncRows(); rebuildSoon(0); estimateSoon(); };
    }
    const hasLyrics = !!(S.song.lyrics && S.song.lyrics.length);
    $('vxLyrics').disabled = !hasLyrics;
    if (!hasLyrics) $('vxLyrics').checked = false;
    $('vxSheet').disabled = !hasSheet;
    if (!hasSheet) $('vxSheet').checked = false;
    $('vxSheetNote').hidden = hasSheet || gtr;
    $('vxSheetLbl').textContent = gtr ? 'Tab' : 'Sheet music';
    $('vxSheetPctLbl').textContent = gtr ? 'Tab size' : 'Sheet size';
    $('vxSheetPct').value = o.sheetPct;
    $('vxSheetPct').nextElementSibling.textContent = o.sheetPct + '%';
    fillRange($('vxSheetPct'));
    // the looks are for the falling notes on the keyboard; guitar videos keep the fretboard's own look
    for (const id of ['vsColorSec', 'vsNoteSec', 'vsFxSec', 'vsPresets']) $(id).hidden = gtr;
    $('vsGtrNote').hidden = !gtr;
    $('vsLookName').hidden = gtr;
    $('vxFit').hidden = $('vxFitLbl').hidden = gtr;
    syncRows();
    syncStyleUI();
    syncButtons();
    for (const [id, key] of [['vxRes', 'res'], ['vxFps', 'fps'], ['vxFormat', 'format'], ['vxFit', 'fit']]) {
      $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(o[key]) === b.dataset.v));
    }
    $('vxWork').hidden = true;
    $('videoStudio').hidden = false;
    firstBuild = true;
    frames = null;
    requestAnimationFrame(build);
    loadPicture();
    estimateSoon(600);
  }
  function close() {
    if (V().busy) return;
    pause();
    restoreVoice();
    clearTimeout(estTimer);
    estSeq++;
    buildSeq++;
    frames = null;
    $('videoStudio').hidden = true;
  }

  async function start() {
    const S = P.state;
    pause();
    clearTimeout(estTimer);
    estSeq++;
    const cfg = { ...cfgNow(), style: { ...style } };
    $('vxWork').hidden = false;
    const bar = $('vxBar'), msg = $('vxMsg');
    const progress = (f, text) => { bar.style.width = (f * 100).toFixed(1) + '%'; msg.textContent = text; };
    progress(0, 'Getting ready…');
    const t0 = performance.now();
    try {
      const { blob } = await V().exportVideo(cfg, progress);
      const name = V().safeName(cfg.introText.title) + '.mp4';
      V().download(blob, name);
      const took = Math.round((performance.now() - t0) / 1000);
      P.app.showToast(`Saved <b>${esc(name)}</b> (${V().fmtSize(blob.size)}) to your Downloads folder. It took ${took < 60 ? took + ' s' : V().fmtTime(took)}.`, 8000);
    } catch (e) {
      if (e.message !== 'cancelled') {
        console.error(e);
        P.app.showToast("The video couldn't be made: " + esc(e.message), 9000);
      }
    } finally {
      $('vxWork').hidden = true;
      if (isOpen() && S.song) { still(); estimateSoon(); }
    }
  }

  // ---------------------------------------------------------------- pictures
  // A still of the video, drawn full size with the settings on this page and saved as a PNG.
  // thumb: the title card at 1440p (for a thumbnail); else the frame in the preview, at the video's resolution
  async function picture(thumb) {
    const S = P.state, o = opts();
    if (!S.song || !pl || V().busy || shooting) return;
    shooting = true;
    pause();
    $('vxThumb').disabled = $('vxShot').disabled = true;
    try {
      const cfg = { ...cfgNow(), style: { ...style } };
      if (thumb) { cfg.intro = true; cfg.logo = o.logo; } // (the title card, even when the video starts without it)
      const [W, H] = V().dims(thumb ? 1440 : o.res, o.format);
      const plan = V().plan(S.song, S.tempo, cfg.intro);
      const f = await V().makeFrames({ ...cfg, W, H, song: S.song, pl: plan, chordList: S.chords, logoSrc: V().logoSrc() });
      const at = thumb ? (V().BLACK_IN + V().HOLD) / 2 + 0.3 : v; // (the title fully shown, before it fades)
      f.reset();
      for (let k = 15; k >= 1; k--) { const t = at - k / 30; if (t > 0) f.draw(t); } // (glows and sparks as they'd be)
      const blob = await f.draw(at).convertToBlob({ type: 'image/png' });
      const name = V().safeName(cfg.introText.title) + (thumb ? ' - thumbnail' : ' - ' + V().fmtTime(v).replace(':', '.')) + '.png';
      V().download(blob, name);
      P.app.showToast(`Saved <b>${esc(name)}</b> (${W}×${H}) to your Downloads folder.`, 6000);
    } catch (e) {
      console.error(e);
      P.app.showToast("The picture couldn't be made: " + esc(e.message), 6000);
    } finally {
      shooting = false;
      $('vxThumb').disabled = $('vxShot').disabled = false;
      if (isOpen()) still(); // (drawing it moved the shared sparks and glows)
    }
  }
  let shooting = false;

  function wire() {
    loadStyle();
    $('vxThumb').onclick = () => picture(true);
    $('vxShot').onclick = () => picture(false);
    seg('vxRes', 'res', Number);
    seg('vxFps', 'fps', Number);
    $('vxSheetPct').oninput = () => {
      opts().sheetPct = +$('vxSheetPct').value;
      $('vxSheetPct').nextElementSibling.textContent = opts().sheetPct + '%';
      fillRange($('vxSheetPct'));
      V().saveOpts();
      rebuildSoon(150);
      estimateSoon();
    };
    seg('vxFormat', 'format', String, () => rebuildSoon(0));
    seg('vxFit', 'fit', String, () => rebuildSoon(0));
    $('videoBtn').onclick = open;
    $('vsBack').onclick = close;
    $('vxGo').onclick = start;
    $('vxStop').onclick = () => V().cancel();
    $('vxTitle').oninput = $('vxSubtitle').oninput = () => { rebuildSoon(400); syncCredits(); };
    $('vxSound').onchange = () => { syncCredits(); if (playing && opts().previewSound !== false) useVoice(); };

    // credits
    $('vsBy').oninput = $('vsComposer').oninput = creditChanged;
    $('vsLicense').onchange = $('vsCreditShow').onchange = creditChanged;
    $('vsLink').oninput = () => {
      const name = nameFromLink($('vsLink').value);
      if (name && !$('vsBy').value.trim()) $('vsBy').value = name;
      creditChanged();
    };
    $('vsCopy').onclick = async () => {
      try { await navigator.clipboard.writeText($('vsDesc').value); }
      catch (e) { $('vsDesc').select(); document.execCommand('copy'); }
      $('vsCopy').textContent = 'Copied ✓';
      setTimeout(() => ($('vsCopy').textContent = 'Copy'), 1600);
    };

    // the preview's controls
    $('vsPlay').onclick = () => (playing ? pause() : play());
    $('vsMute').onclick = () => {
      opts().previewSound = opts().previewSound === false;
      V().saveOpts();
      if (opts().previewSound === false) P.Synth.stopAll();
      else if (playing) useVoice();
      syncButtons();
    };
    $('vsSeek').oninput = () => {
      if (!pl) return;
      v = ($('vsSeek').value / 1000) * pl.total;
      P.Synth.stopAll();
      if (playing) frames.reset();
      else redraw();
      syncSeek();
    };

    // the look
    $('vsPresets').onclick = (e) => {
      const b = e.target.closest('[data-preset]');
      if (!b) return;
      const { image, picName, picId } = style;
      // (changed in place: the preview's frames hold on to this same object)
      for (const k of Object.keys(style)) delete style[k];
      Object.assign(style, presetStyle(b.dataset.preset), { preset: b.dataset.preset, image, picName, picId });
      saveStyle();
      syncStyleUI();
      redraw();
      estimateSoon();
    };
    for (const [id, key] of SEGS) {
      $(id).onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (key === 'bg' && b.dataset.v === 'picture' && !style.image) { $('vsPicFile').click(); return; } // (picked first)
        if (key === 'keyType' && b.dataset.v !== style.keyType) {
          const toOld = b.dataset.v === 'old', fromOld = style.keyType === 'old';
          if (toOld && sameKeys(style, KEYS_USUAL)) { changed({ keyType: 'old', ...KEYS_OLD }); return; }
          if (fromOld && sameKeys(style, KEYS_OLD)) { changed({ keyType: b.dataset.v, ...KEYS_USUAL }); return; }
        }
        changed({ [key]: b.dataset.v });
      };
    }
    for (const [id, key] of COLS) $(id).oninput = () => changed({ [key]: $(id).value });
    for (const [id, key] of SLIDERS) $(id).oninput = () => changed({ [key]: +$(id).value });
    for (const [id, key] of CHECKS) $(id).onchange = () => changed({ [key]: $(id).checked });
    $('vsPicBtn').onclick = () => $('vsPicFile').click();
    $('vsPicFile').onchange = () => {
      const f = $('vsPicFile').files[0];
      $('vsPicFile').value = '';
      if (f) pickPicture(f);
    };

    // keys while the page is open: Space plays the preview, arrows move it, Esc goes back
    // (and nothing reaches the app's own shortcuts or the computer-key piano)
    window.addEventListener('keydown', (e) => {
      if (!isOpen()) return;
      e.stopImmediatePropagation();
      const typing = (e.target.tagName === 'INPUT' && !['range', 'checkbox', 'color'].includes(e.target.type)) || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA';
      if (e.code === 'Escape') { if ($('vxWork').hidden) close(); return; }
      if (typing || !$('vxWork').hidden) return;
      if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
      else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && pl && e.target.type !== 'range') {
        e.preventDefault();
        v = Math.max(0, Math.min(pl.total, v + (e.code === 'ArrowLeft' ? -5 : 5)));
        P.Synth.stopAll();
        if (playing) frames.reset(); else redraw();
        syncSeek();
      }
    }, true);
    window.addEventListener('keyup', (e) => { if (isOpen()) e.stopImmediatePropagation(); }, true);
    new ResizeObserver(() => { if (isOpen()) rebuildSoon(200); }).observe($('vsFrame'));
  }

  P.VideoStudio = { open, close, get style() { return style; }, PRESETS, _state: () => ({ v, playing, pl, frames: !!frames }) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
