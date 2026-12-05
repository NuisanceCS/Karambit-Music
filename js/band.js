// The band: a Guitar Pro file's own instruments, played by alphaTab's synthesizer with a General MIDI SoundFont
// (SONiVOX, lib/soundfont), in step with Karambit. It follows the song's clock: it plays while the song plays,
// stops while "Wait for me" waits, and follows the speed, jumps, loops and dragging the strip. Your own part is
// heard only in Listen (while you play, it's yours to play). The Band button opens its menu: on and off, its
// volume, and each track with a mute button.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const st = () => P.app.state;
  const FAMILIES = ['Piano', 'Chromatic percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe',
    'Synth lead', 'Synth pad', 'Synth effects', 'World', 'Percussion', 'Sound effects'];
  const SPEAKER = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path class="on" d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18.5 6.5a7.5 7.5 0 0 1 0 11"/><path class="off" d="m16 9.5 5 5m0-5-5 5"/></svg>';

  let synth = null, sfState = 'none'; // none | loading | ready | failed
  let loadedKey = '', score = null, midiReady = false, songSig = '';
  let open = false, wired = false;
  let applied = new Map(); // channel -> muted, as last sent to the synth

  const isGp = () => { const b = st().baseSong; return !!(b && b.source && b.source.kind === 'gp' && b.gp); };
  const opts = () => st().opts;
  const mutesFor = () => {
    const o = opts();
    if (!o.bandMutes) o.bandMutes = {};
    return new Set(o.bandMutes[st().songKey] || []);
  };
  // On, set up for this song, and ready to play: Karambit's own synth then leaves the song's notes to the band
  const active = () => !!(opts().bandOn && isGp() && synth && sfState === 'ready' && midiReady && loadedKey === keyNow());
  const keyNow = () => { const S = st(); return S.songKey + '|' + S.baseSong.source.bytes.length; };

  function readFile(url) {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest(); // (works from file:// in the app as well as over http)
      x.open('GET', url);
      x.responseType = 'arraybuffer';
      x.onload = () => (x.status === 200 || (x.status === 0 && x.response) ? res(new Uint8Array(x.response)) : rej(new Error('status ' + x.status)));
      x.onerror = () => rej(new Error("couldn't read " + url));
      x.send();
    });
  }

  function ensureSynth() {
    if (synth || !window.alphaTab) return synth;
    const at = window.alphaTab;
    // The sound output first: the synth takes its sample rate from it when it's made, and before the output has
    // started it assumes 44,100 a second. On a 48,000 setup (most Windows PCs) the band then played 9% fast and sharp.
    const out = new at.synth.AlphaSynthScriptProcessorOutput();
    try { out.activate(); } catch (e) {}
    synth = new at.synth.AlphaSynth(out, 500);
    synth.soundFontLoaded.on(() => { sfState = 'ready'; render(); });
    synth.soundFontLoadFailed.on((e) => { sfState = 'failed'; console.warn('Band: the SoundFont failed to load', e); render(); });
    synth.midiLoaded.on(() => { midiReady = true; applied = new Map(); render(); });
    synth.midiLoadFailed.on((e) => { console.warn('Band: the song failed to load', e); render(); });
    sfState = 'loading';
    readFile('lib/soundfont/sonivox.sf2')
      .then((bytes) => synth.loadSoundFont(bytes, false))
      .catch((e) => { sfState = 'failed'; console.warn('Band:', e); render(); });
    setVolume();
    // browsers start sound only after a click or key press
    const wake = () => { try { synth.output.activate(); } catch (e) {} };
    document.addEventListener('pointerdown', wake, true);
    document.addEventListener('keydown', wake, true);
    return synth;
  }

  // The song's MIDI, every track, for the synth
  function loadSong() {
    const S = st();
    const key = keyNow();
    if (loadedKey === key) return;
    loadedKey = key;
    midiReady = false;
    score = null;
    try {
      const at = window.alphaTab, settings = new at.Settings();
      score = at.importer.ScoreLoader.loadScoreFromBytes(S.baseSong.source.bytes, settings);
      const midi = new at.midi.MidiFile();
      new at.midi.MidiFileGenerator(score, settings, new at.midi.AlphaSynthMidiFileHandler(midi)).generate();
      synth.loadMidiFile(midi);
    } catch (e) {
      console.warn("Band: couldn't read the song's instruments", e);
      score = null;
    }
  }

  // The mix. The main volume sets your part (and the whole band with it); the band slider sets the other
  // instruments, as a share of that. Your part sits a little above the rest (OTHERS), so you can pick it out.
  const OTHERS = 0.6; // the other tracks' level against your part at 100% (about 4 dB under it)
  function setVolume() {
    if (!synth) return;
    const o = opts();
    synth.masterVolume = o.muted ? 0 : Math.pow((o.volume == null ? 100 : o.volume) / 100, 2);
    applyMix();
  }
  const bandLevel = () => { const v = opts().bandVol; return Math.pow((v == null ? 100 : v) / 100, 2) * OTHERS; };

  // Each track's channels: muted or not (the ones you muted, and your own part except in Listen), and how loud
  function applyMix() {
    if (!synth || !score || !midiReady) return;
    const S = st(), mutes = mutesFor(), mine = S.baseSong.gp.part, others = bandLevel();
    const semis = (S.baseSong.transpose && S.baseSong.transpose.semis) || 0; // the song moved to another key: the band moves with it
    for (const tr of score.tracks) {
      const off = mutes.has(tr.index) || (tr.index === mine && S.mode !== 'listen');
      const vol = tr.index === mine ? 1 : others;
      const tp = tr.staves.some((s) => s.isPercussion) ? 0 : semis;
      for (const ch of new Set([tr.playbackInfo.primaryChannel, tr.playbackInfo.secondaryChannel])) {
        const was = applied.get(ch) || {};
        if (was.off !== off) synth.setChannelMute(ch, off);
        if (was.vol !== vol) synth.setChannelVolume(ch, vol);
        if ((was.tp || 0) !== tp && synth.setChannelTranspositionPitch) synth.setChannelTranspositionPitch(ch, tp);
        applied.set(ch, { off, vol, tp });
      }
    }
  }

  // Every frame: start, stop and steer the band to match the song
  let playing = false;
  function tick() {
    requestAnimationFrame(tick);
    if (!P.app) return;
    const S = st();
    const sig = S.songKey + '|' + (isGp() ? S.baseSong.gp.part : '') + '|' + S.instrument + '|' + S.mode;
    if (sig !== songSig) { songSig = sig; refresh(); }
    if (!synth) return;
    const ready = active();
    if (ready) applyMix();
    const want = ready && S.song && S.playing && !S.waiting && !S.finished && S.time >= 0 && !document.querySelector('.sheet-wrap.scrubbing');
    if (!want) {
      if (playing) { synth.pause(); playing = false; }
      return;
    }
    if (synth.playbackSpeed !== S.tempo) synth.playbackSpeed = S.tempo;
    // Where the band is. alphaTab gives it in time at the playing speed (song time / speed), and only moves it on
    // a block of sound at a time (about a tenth of a second), so it's carried on smoothly between the blocks.
    const now = performance.now(), raw = synth.timePosition;
    if (raw !== pos.raw) { pos.raw = raw; pos.at = now; }
    const est = ((pos.raw + (now - pos.at)) * synth.playbackSpeed) / 1000;
    if (!playing || Math.abs(est - S.time) > 0.15) {
      synth.timePosition = (S.time * 1000) / synth.playbackSpeed;
      pos.raw = synth.timePosition;
      pos.at = now;
    }
    if (!playing) { synth.play(); playing = true; }
    if (applied.size === 0 || now - pos.mixAt > 2000) { applied = new Map(); pos.mixAt = now; applyMix(); } // (set again now and then, in case a jump reset the channels)
  }
  const pos = { raw: 0, at: 0, mixAt: 0 };

  // A new song, part, instrument or mode
  function refresh() {
    const gp = isGp();
    $('bandBox').hidden = !gp;
    if (!gp) { hide(); return; }
    if (opts().bandOn) { ensureSynth(); loadSong(); }
    else { score = null; loadedKey = ''; midiReady = false; } // (read again when it's turned on or its menu opens)
    applied = new Map();
    render();
  }

  // ---------------------------------------------------------------- the menu
  function familyOf(tr) {
    if (tr.staves.some((s) => s.isPercussion)) return 'Drums';
    const p = tr.playbackInfo.program;
    if (p >= 32 && p <= 39) return 'Bass';
    if (p >= 24 && p <= 31) return p >= 29 ? 'Electric guitar (distorted)' : p >= 26 ? 'Electric guitar' : 'Acoustic guitar';
    if (p >= 52 && p <= 54) return 'Voice';
    return FAMILIES[Math.floor(p / 8)] || 'Instrument';
  }
  function tracks() {
    if (score) return score.tracks;
    return [];
  }
  function render() {
    if (!wired || !P.app || !isGp()) return;
    const S = st(), o = opts(), on = !!o.bandOn;
    $('bandBtn').classList.toggle('on', on);
    $('bandBtn').title = on ? "The band is on: the song's other instruments play along with you" : "The band is off: turn it on to hear the song's other instruments";
    $('bandOn').setAttribute('aria-checked', String(on));
    $('bandOn').classList.toggle('on', on);
    $('bandVol').value = o.bandVol == null ? 100 : o.bandVol;
    $('bandVolOut').textContent = $('bandVol').value + '%';
    $('bandCard').classList.toggle('off', !on);
    if (!open) return;
    const mutes = mutesFor(), mine = S.baseSong.gp.part, listen = S.mode === 'listen';
    let msg = '';
    if (on && sfState === 'loading') msg = 'Loading the instruments…';
    else if (on && sfState === 'failed') msg = "The band's instruments couldn't be loaded.";
    else if (on && !score && loadedKey) msg = "This file's instruments couldn't be read.";
    $('bandMsg').textContent = msg;
    $('bandMsg').hidden = !msg;
    const list = score ? tracks() : (S.baseSong.gp.parts || []).map((p) => ({ index: p.index, name: p.name }));
    $('bandTracks').innerHTML = list.map((tr) => {
      const you = tr.index === mine;
      const muted = mutes.has(tr.index);
      const sub = you ? (listen ? 'Your part · at the main volume' : 'Your part · heard in Listen') : tr.staves ? familyOf(tr) : '';
      return `<div class="band-row${muted ? ' muted' : ''}${you ? ' you' : ''}">` +
        `<span class="band-name"><b>${P.app.esc(tr.name || 'Track ' + (tr.index + 1))}</b>${sub ? `<small>${P.app.esc(sub)}</small>` : ''}</span>` +
        `<button class="band-mute${muted ? ' muted' : ''}" data-i="${tr.index}" title="${muted ? 'Unmute' : 'Mute'} ${P.app.esc(tr.name || 'this track')}" aria-pressed="${muted}">${SPEAKER}</button></div>`;
    }).join('');
  }

  function show() {
    open = true;
    $('bandPop').hidden = false;
    $('bandBtn').classList.add('open');
    $('bandBtn').setAttribute('aria-expanded', 'true');
    if (opts().bandOn) { ensureSynth(); loadSong(); }
    else if (!score) {
      // the list of tracks, even with the band off
      try { score = window.alphaTab.importer.ScoreLoader.loadScoreFromBytes(st().baseSong.source.bytes, new window.alphaTab.Settings()); } catch (e) {}
    }
    render();
  }
  function hide() {
    if (!open) return;
    open = false;
    $('bandPop').hidden = true;
    $('bandBtn').classList.remove('open');
    $('bandBtn').setAttribute('aria-expanded', 'false');
  }

  function wire() {
    if (wired) return;
    wired = true;
    $('bandBtn').onclick = (e) => { e.stopPropagation(); $('bandBtn').blur(); open ? hide() : show(); };
    $('bandOn').onclick = () => {
      const o = opts();
      o.bandOn = !o.bandOn;
      P.app.saveOpts();
      $('bandOn').blur();
      if (o.bandOn) { ensureSynth(); loadSong(); }
      else if (synth && playing) { synth.pause(); playing = false; }
      render();
    };
    $('bandVol').addEventListener('keydown', (e) => e.stopPropagation());
    $('bandVol').oninput = () => { opts().bandVol = +$('bandVol').value; setVolume(); render(); };
    $('bandVol').onchange = () => P.app.saveOpts();
    $('bandTracks').onclick = (e) => {
      const b = e.target.closest('.band-mute');
      if (!b) return;
      b.blur();
      const o = opts(), i = +b.dataset.i, m = mutesFor();
      m.has(i) ? m.delete(i) : m.add(i);
      o.bandMutes[st().songKey] = [...m];
      P.app.saveOpts();
      applyMix();
      render();
    };
    // the app's own volume (and mute) turns the band up and down too
    $('volume').addEventListener('input', () => setTimeout(setVolume));
    $('volBtn').addEventListener('click', () => setTimeout(setVolume));
    $('volBox').addEventListener('wheel', () => setTimeout(setVolume), { passive: true });
    document.addEventListener('pointerdown', (e) => { if (open && !e.target.closest('#bandBox')) hide(); });
    window.addEventListener('keydown', (e) => { if (open && e.code === 'Escape') { hide(); e.stopImmediatePropagation(); } }, true);
    requestAnimationFrame(tick);
  }

  P.Band = { wire, show, hide, get active() { return active(); }, get open() { return open; }, get synth() { return synth; } };
  wire(); // (this script loads at the end of the page, after the toolbar)
})();
