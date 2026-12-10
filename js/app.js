// Karambit main loop: song timing, "wait for me" logic, scoring, and the controls.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);

  const LEAD_IN = 2;      // real seconds before the first note
  const EARLY = 0.4;      // real seconds you may play a note before it reaches the line (wait mode)
  const FLOW_WIN = 0.25;  // real seconds either side that count as "on time" (play-along mode)

  const S = {
    song: null,
    steps: [], stepIdx: 0,
    time: 0, playing: false, waiting: false, finished: false,
    mode: 'wait', tempo: 1,
    hide: new Set(), // a song's other parts hidden completely: not drawn, not heard, not in videos
    play: new Set(['R', 'L']), // the parts you play: the hands 'R' and 'L', and a song's other instruments ('M', 'M2'...)
    range: { lo: 48, hi: 84 },
    held: new Map(),   // midi -> 'good' | 'bad' | 'heard'  (keys held right now)
    keyFx: new Map(),  // midi -> {kind, until}  (short flashes, e.g. from the mic)
    audioCursor: 0,
    ghostCursor: 0, // the other hand's notes (a piano piece on the guitar), for "Hear both"
    loop: { a: null, b: null },
    stats: { hits: 0, wrong: 0, missed: 0 },
    markers: [],       // saved spots to jump back to (song seconds)
    chords: [],        // chord changes in the song, for the labels next to falling notes
    opts: { names: true, chords: true, other: false, mySound: true, midiSound: false, octave: false, fit: false, sheet: true, sens: 5, leeway: 40, bandOn: true, bandVol: 100, gHand: 'R', gHearBoth: false, pedal: false, sound: 'grand', lyrics: true, volume: 100, muted: false, sheetScale: 1, sheetMin: false, libSort: 'added', numerals: true, glow: true,
      // guitar: which instrument is out, its tuning, frets shown, sound, view, input and monitoring
      instrument: 'piano', gTuning: null, gFrets: 22, gSound: 'acoustic', gView: 'notes', gPatterns: {}, gLatency: 0,
      micDevice: '', micChannel: 'both', gMonitor: false, gTone: 'clean', gMonVol: 70 },
    instrument: 'piano',
    gtr: null,          // guitar settings for the open song: { tuning, capo, frets, view, pattern }
    baseSong: null,     // the song as read from its file (S.song is the version for the instrument)
    strumTimes: [],     // song times of recent strums (for the strum pattern's ticks)
    // (a part turned off is played for you: a song's other instruments always, a hand with "Play the other hand")
    // (a ghost note, left out by an easier level, is never yours to play)
    isActive: (n) => !n.ghost && (S.instrument === 'guitar' || S.play.has(n.hand || 'R')),
    // a ghost in a hand you play: faint and, unless "Hear ghosts" is on, silent
    ghostMine: (n) => !!n.ghost && S.instrument === 'piano' && S.play.has(n.hand || 'R'),
    get currentStep() { return S.steps[S.stepIdx] || null; },
  };
  P.state = S; // handy for debugging in the console

  // ------------------------------------------------------------ settings persistence
  try { Object.assign(S.opts, JSON.parse(localStorage.getItem('keyfall.opts') || '{}')); } catch (e) {}
  if ((S.opts.optsV || 0) < 2) { S.opts.chords = true; S.opts.optsV = 2; } // chord names are on unless turned off since
  if (S.opts.ghostVol == null) S.opts.ghostVol = S.opts.ghostSound ? 60 : 0; // (ghost notes were on/off before they had a volume)
  delete S.opts.ghostSound;
  S.opts.level = 'full'; // (the difficulty never carries over: Karambit always opens on the full song)
  if (S.opts.optsV < 3) { S.opts.bandVol = 100; S.opts.optsV = 3; } // (the band's slider is now the other instruments, against the main volume)
  S.opts.fit = false; // every song starts with the full keyboard
  S.instrument = S.opts.instrument === 'guitar' ? 'guitar' : 'piano';
  if (!localStorage.getItem('keyfall.soundChosen')) S.opts.sound = 'grand'; // the recorded grand is the default until someone picks a sound
  const saveOpts = () => localStorage.setItem('keyfall.opts', JSON.stringify(S.opts));

  // ------------------------------------------------------------ song setup
  // instrument: the library the song came from ('piano' | 'guitar'); Karambit switches to it
  async function loadSong(song, title, key, instrument) {
    song.title = title || song.title || 'Untitled';
    const prevInst = S.instrument;
    if (instrument && instrument !== S.instrument) setInstrument(instrument, true);
    const prev = [S.baseSong, S.songKey, S.origSong];
    S.songKey = key || 'song:' + song.title + ':' + (song.notes.length || (song.chordList || []).length);
    S.origSong = song;
    S.baseSong = transposed(song); // (in the key chosen for it, if one was)
    S.play = new Set(['R', 'L']); // (each song starts with both hands, its other instruments played for you)
    S.hide = new Set();
    S.mode = 'listen'; // (each song opens in Listen, to hear it first)
    S.opts.level = 'full'; // (the easier levels are for now: every song opens as the full song)
    try {
      setupSong(false);
    } catch (err) {
      [S.baseSong, S.songKey, S.origSong] = prev;
      if (S.instrument !== prevInst) setInstrument(prevInst, true);
      throw err;
    }
    S.loop = { a: null, b: null };
    S.markers = loadMarkers();
    renderMarkers();
    S.playing = false;
    $('songTitle').textContent = song.title;
    renderInfo();
    $('infoPanel').hidden = true;
    renderKeyPanel();
    showLibrary(false);
    updateButtons();
    await loadSheet();
    P.ScorePage.songChanged();
  }

  // ------------------------------------------------------------ the key: a song moved up or down, or written with another key signature
  // Saved per song ({ semis, fifths }: see transpose.js); every part of a Guitar Pro file moves together
  const TRANSPOSE = 'keyfall.transpose';
  // (a library song keeps it in its library entry, with a copy in the settings; other songs in the settings)
  const transposeSetting = () => {
    const own = S.origSong && S.origSong.keySetting;
    return own !== undefined && own !== null ? own : readJSON(TRANSPOSE, {})[S.songKey] || null;
  };
  function transposed(song) {
    try { return P.Transpose.apply(song, transposeSetting()); } catch (err) { console.error(err); return song; }
  }
  function setTranspose(setting) {
    if (!S.origSong) return;
    const all = readJSON(TRANSPOSE, {});
    const orig = P.Transpose.keyOf(S.origSong);
    const semis = Math.max(-12, Math.min(12, (setting && setting.semis) || 0));
    let fifths = setting && setting.fifths != null ? setting.fifths : null;
    let minor = setting && setting.minor != null ? !!setting.minor : null;
    if (fifths != null && fifths === P.Transpose.defaultKey(orig.fifths, semis)) fifths = null; // (the usual one)
    if (minor === orig.minor) minor = null;
    const value = semis || fifths != null || minor != null ? { semis, fifths, minor } : null;
    if (value) all[S.songKey] = value;
    else delete all[S.songKey];
    localStorage.setItem(TRANSPOSE, JSON.stringify(all));
    S.origSong.keySetting = value;
    if (/^lib:/.test(S.songKey)) P.Library.saveKey(S.songKey.slice(4), value).catch((e) => console.warn('Saving the key failed', e));
    const prev = S.baseSong, wasPlaying = S.playing;
    S.baseSong = transposed(S.origSong);
    try { setupSong(true); } catch (err) { S.baseSong = prev; setupSong(true); showToast(esc(err.message), 6000); }
    S.playing = wasPlaying;
    loadSheet();
    renderInfo();
    updateButtons();
    P.ScorePage.songChanged();
    renderKeyPanel();
  }
  const semisText = (n) => (n === 12 ? 'an octave' : n + (n === 1 ? ' semitone' : ' semitones'));
  let keyKeepNotes = false; // the Key panel's "only rewrite the key signature" box
  function renderKeyPanel() {
    const btn = $('keyBtn'), box = $('keyPanel');
    btn.hidden = !S.origSong;
    if (!S.origSong) { box.hidden = true; return; }
    const T = P.Transpose, set = transposeSetting() || { semis: 0, fifths: null, minor: null };
    if (set.minor === undefined) set.minor = null;
    const d = T.describe(S.origSong, set), moved = !!(set.semis || set.fifths != null || set.minor != null);
    $('keyLbl').textContent = 'Key: ' + d.name.replace(' major', '').replace(' minor', 'm');
    btn.classList.toggle('on', moved);
    btn.title = (moved ? `Now in ${d.name} (written in ${d.fromName})` : `In ${d.name}`) + '. Click to play the song in another key';
    if (box.hidden) return;
    const f0 = d.from.fifths;
    if (set.fifths != null && !set.semis) keyKeepNotes = !d.shift || keyKeepNotes; // (a song saved with only its signature changed)
    // the keys to pick: picking one moves the song into it (the nearest way, up or down), unless the box is ticked
    const opt = (f, mi) => `<option value="${f}:${mi ? 1 : 0}">${T.keyName(f, mi)} (${T.sigText(f)})</option>`;
    const majors = [], minors = [];
    for (let f = 7; f >= -7; f--) {
      if (!(f === f0 && !d.from.minor)) majors.push(opt(f, false));
      if (!(f === f0 && d.from.minor)) minors.push(opt(f, true));
    }
    const sh = set.semis;
    const gtr = S.instrument === 'guitar';
    box.innerHTML = `<div class="kp-head"><h3>Key</h3><button id="kpClose">Done</button></div>
      <p class="hint">Written in <b>${d.fromName}</b>${moved ? `, now ${d.shift && sh ? 'played' : 'written'} in <b>${d.name}</b>` : ''}.</p>
      <div class="kp-label">Key</div>
      <div class="kp-row"><select id="kpSig" class="part-sel" aria-label="Key">
        <option value="orig">Original: ${d.fromName} (${T.sigText(f0)})</option>
        <optgroup label="Major keys">${majors.join('')}</optgroup>
        <optgroup label="Minor keys">${minors.join('')}</optgroup></select></div>
      <div class="kp-label">Higher or lower</div>
      <div class="kp-row kp-step"><button id="kpDown" title="Down a semitone" ${sh <= -12 ? 'disabled' : ''}>−</button>
        <span>${sh ? `${sh > 0 ? 'Up' : 'Down'} ${semisText(Math.abs(sh))}` : 'Where it was written'}</span>
        <button id="kpUp" title="Up a semitone" ${sh >= 12 ? 'disabled' : ''}>+</button></div>
      <label class="kp-keep"><input type="checkbox" id="kpKeep" ${keyKeepNotes ? 'checked' : ''}> Only rewrite the key signature (the notes stay where they are)</label>
      <p class="hint">${!d.shift || (!sh && set.minor != null)
        ? `The notes sound just as written; only the sheet music and the key's name changed. Untick the box and pick a key to play it there.`
        : sh ? `Every note moves ${sh > 0 ? 'up' : 'down'} ${semisText(Math.abs(sh))}: the falling notes, the sound and the sheet music${gtr ? ', with the notes found new frets on the neck' : ''}.`
        : 'Pick a key and the whole song moves into it: the falling notes, the sound and the sheet music.'}</p>
      <button id="kpReset" ${moved ? '' : 'disabled'}>Back to the original key</button>`;
    $('kpSig').value = !moved ? 'orig' : `${d.f1}:${d.minor ? 1 : 0}`;
    if ($('kpSig').selectedIndex < 0) $('kpSig').value = 'orig';
    $('kpDown').onclick = () => setTranspose({ semis: sh - 1, fifths: null, minor: set.minor });
    $('kpUp').onclick = () => setTranspose({ semis: sh + 1, fifths: null, minor: set.minor });
    $('kpKeep').onchange = () => { keyKeepNotes = $('kpKeep').checked; };
    $('kpSig').onchange = () => {
      const v = $('kpSig').value;
      if (v === 'orig') return setTranspose(null);
      const [f, mi] = v.split(':').map(Number);
      if (keyKeepNotes) return setTranspose({ semis: 0, fifths: f, minor: !!mi });
      // moved: the nearest way to the key's signature (up to 6 semitones up, or 5 down)
      let semis = (((7 * (f - f0)) % 12) + 12) % 12;
      if (semis > 6) semis -= 12;
      setTranspose({ semis, fifths: f, minor: !!mi });
    };
    $('kpReset').onclick = () => setTranspose(null);
    $('kpClose').onclick = () => { box.hidden = true; };
  }
  function toggleKeyPanel() {
    const box = $('keyPanel');
    if (!S.origSong) return;
    box.hidden = !box.hidden;
    if (box.hidden) return;
    const r = $('keyBtn').getBoundingClientRect();
    box.style.top = Math.round(r.bottom + 8) + 'px';
    box.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - 348, r.left))) + 'px';
    renderKeyPanel();
  }

  // The same note twice at the same moment (a guitar score's notation staff and tab staff, two parts in
  // unison): keep one, preferring the copy that says which string and fret.
  function dedupe(notes) {
    const seen = new Map();
    const out = [];
    for (const n of notes) {
      const k = Math.round(n.start * 100) + ':' + n.midi;
      const had = seen.get(k);
      if (had) { if (n.str && !had.str) out[out.indexOf(had)] = n, seen.set(k, n); continue; }
      seen.set(k, n);
      out.push(n);
    }
    return out;
  }

  // Guitar settings for the open song: its own (saved when changed), else what the file says, else the usual
  const GTR_SONGS = 'keyfall.gtrSongs';
  // each part of a Guitar Pro file keeps its own tuning, capo and view
  const gtrKey = () => S.songKey + (S.baseSong && S.baseSong.gp ? '#' + S.baseSong.gp.part : '');
  function guitarSettings(base) {
    const saved = readJSON(GTR_SONGS, {})[gtrKey()] || {};
    const std = P.Guitar.TUNINGS[0].notes;
    const fileTuning = base.guitar && base.guitar.tuning;
    const tuning = saved.tuning || fileTuning || S.opts.gTuning || std;
    const beats = base.beats || parseInt((base.info && base.info.time) || '4', 10) || 4;
    return {
      tuning: tuning.slice(),
      capo: saved.capo != null ? saved.capo : (base.guitar && base.guitar.capo) || 0,
      frets: S.opts.gFrets || 22,
      view: saved.view || (base.chordOnly ? 'chords' : base.guitar && base.guitar.tab ? 'notes' : S.opts.gView || 'notes'), // a tab opens on its notes
      // (a song with notes strums what its tab has, unless another pattern was picked for it)
      pattern: saved.pattern || (!base.chordOnly && base.notes && base.notes.length ? 'tab' : S.opts.gPatterns[beats] || P.Guitar.patternsFor(beats)[0].id),
      fromFile: !!fileTuning,
    };
  }
  // Change guitar settings (tuning, capo, view, pattern for this song; frets for all songs) and redo the song
  function setGuitar(ch) {
    if (!S.gtr || !S.baseSong) return;
    const all = readJSON(GTR_SONGS, {});
    const mine = all[gtrKey()] || {};
    for (const k of ['tuning', 'capo', 'view', 'pattern']) if (k in ch) mine[k] = ch[k];
    all[gtrKey()] = mine;
    localStorage.setItem(GTR_SONGS, JSON.stringify(all));
    if ('tuning' in ch && !(S.baseSong.guitar && S.baseSong.guitar.tuning)) S.opts.gTuning = ch.tuning; // the usual tuning for songs that don't say
    if ('frets' in ch) S.opts.gFrets = ch.frets;
    if ('view' in ch) S.opts.gView = ch.view;
    if ('pattern' in ch && ch.pattern !== 'tab') { const b = P.GuitarView.beatAt(S, S.time).beats; S.opts.gPatterns[b] = ch.pattern; }
    saveOpts();
    const wasPlaying = S.playing;
    try { setupSong(true); } catch (err) { showToast(esc(err.message), 6000); return; }
    S.playing = wasPlaying;
    loadSheet();
    updateButtons();
    renderInfo();
    if (ch.view === 'chords' && S.gtr.view !== 'chords') showToast('This song is a single melody with no chords to strum, so it stays in the Notes view.', 4500);
  }

  // A guitar part played on the piano: the notes from middle C up are the right hand's (treble staff), the
  // ones below it the left hand's (bass staff), as the sheet music written from a guitar part splits them.
  // (Guitar mode gives every note back to the one guitar.)
  function splitGuitarHands(notes) {
    if (!notes.length || !notes.every((n) => n.str) || notes.some((n) => n.hand === 'L')) return;
    for (const n of notes) n.hand = n.midi < 60 ? 'L' : 'R';
  }
  // A piano piece (its notes in both hands, and no guitar frets of its own)
  function pianoHands(base) {
    if (!base || base.chordOnly || !base.notes) return false;
    let l = 0, r = 0;
    for (const n of base.notes) { if (n.str) return false; if (n.hand === 'L') l++; else r++; }
    return l > 0 && r > 0;
  }
  // Make S.song, the version of the song for the instrument out now: for the guitar every note gets a
  // string and fret (or the chords get their shapes). keepTime: stay at the same spot in the song.
  function setupSong(keepTime) {
    const base = S.baseSong;
    const t = S.time;
    let song;
    base.notes = dedupe(base.notes || []);
    if (S.instrument === 'guitar') {
      S.gtr = guitarSettings(base);
      // a piano piece: one hand's part at a time (the treble or the bass staff); both at once is too much for one guitar
      // The other hand's part comes along as ghosts: drawn faintly where it would be played, never judged,
      // and heard with "Hear both"
      const notesOnly = () => {
        const hand = pianoHands(base) ? (S.opts.gHand === 'L' ? 'L' : 'R') : null;
        const part = hand ? base.notes.filter((n) => n.hand === hand) : null;
        if (!part || !part.length) return P.Guitar.prepare(base, S.gtr, 'notes');
        const g = P.Guitar.prepare({ ...base, notes: part }, S.gtr, 'notes');
        const other = base.notes.filter((n) => n.hand !== hand);
        g.ghosts = other.length ? P.Guitar.prepare({ ...base, notes: other }, S.gtr, 'notes').notes.sort((a, b) => a.start - b.start || a.midi - b.midi) : [];
        return g;
      };
      if (S.gtr.view === 'chords' && !base.chordOnly) {
        // (the chords are found from every note, both hands)
        const notesVer = finishSong(P.Guitar.prepare(base, S.gtr, 'notes'), base);
        const saved = [S.song, S.musicKey];
        S.song = notesVer; S.musicKey = P.songKey(notesVer);
        buildChords();
        const detected = S.chords;
        [S.song, S.musicKey] = saved;
        song = P.Guitar.prepare(base, S.gtr, 'chords', detected);
        song.tabSong = notesVer; // (the tab at the top stays the real notes, with the chord names under it)
        if (!song.notes.length) {
          song = notesOnly();
          S.gtr.view = 'notes';
        }
      } else song = notesOnly();
    } else {
      S.gtr = null;
      song = base.chordOnly ? P.Guitar.prepare(base, { tuning: P.Guitar.TUNINGS[0].notes, capo: 0, frets: 22 }, 'notes') : base;
      splitGuitarHands(song.notes);
    }
    finishSong(song, base);
    if (P.Difficulty) P.Difficulty.mark(song, S.instrument === 'piano' ? S.opts.level : 'full');
    S.song = song;
    S.musicKey = P.songKey(song); // the key the music is in (C major...), for the chord numbers
    // with a capo, chord names are the shapes held behind it, so their numbers count from the key of the shapes
    S.shapeKey = S.gtr && S.gtr.capo ? P.songKey({ notes: song.notes.map((n) => ({ midi: n.midi - S.gtr.capo, dur: n.dur })) }) : S.musicKey;
    computeRange();
    rebuildSteps();
    buildChords();
    if (song.chordList) for (const c of song.chordList) c.numeral = c.chord ? P.romanFor(c.chord, S.shapeKey || S.musicKey) : '';
    S.strumTimes = [];
    if (keepTime) seekTo(Math.min(t, song.duration));
    else restart();
    applyInstrumentUI();
  }
  // ------------------------------------------------------------ piano or guitar
  // fromSong: switching because a song of the other instrument is being opened (it gets set up then)
  function setInstrument(inst, fromSong) {
    if (inst !== 'guitar') inst = 'piano';
    if (inst === S.instrument) { applyInstrumentUI(); return; }
    const prev = S.instrument;
    S.instrument = S.opts.instrument = inst;
    saveOpts();
    if (S.baseSong && !fromSong) {
      try {
        const wasPlaying = S.playing;
        setupSong(true);
        S.playing = wasPlaying;
      } catch (err) {
        showToast(esc(err.message), 6000);
        S.instrument = S.opts.instrument = prev;
        saveOpts();
        setupSong(true);
      }
      loadSheet();
      renderInfo();
    }
    applyInstrumentUI();
    fillSounds();
    chooseSound(S.instrument === 'guitar' ? S.opts.gSound : S.opts.sound, false);
    if (P.Input.mic.on) applyMonitor();
    if (!$('library').classList.contains('hidden')) renderLibrary();
    updateButtons();
  }
  function applyInstrumentUI() {
    const gtr = S.instrument === 'guitar';
    document.body.classList.toggle('guitar', gtr);
    loadCalibration(); // (the piano and the guitar each have their own)
    document.title = 'Karambit · ' + (gtr ? 'guitar' : 'piano') + ' practice';
    for (const b of $('instSeg').children) { b.classList.toggle('on', b.dataset.v === S.instrument); b.setAttribute('aria-checked', b.dataset.v === S.instrument); }
    $('handsSeg').hidden = gtr;
    $('pedalBtn').hidden = gtr;
    $('pedalBtn').classList.toggle('on', !!S.opts.pedal);
    $('pedalBtn').setAttribute('aria-pressed', String(!!S.opts.pedal));
    $('gViewSeg').hidden = !gtr;
    $('gHandSeg').hidden = !(gtr && S.gtr && S.gtr.view === 'notes' && pianoHands(S.baseSong));
    $('gBothBtn').hidden = $('gHandSeg').hidden;
    $('gBothBtn').classList.toggle('on', !!S.opts.gHearBoth);
    $('gBothBtn').setAttribute('aria-pressed', String(!!S.opts.gHearBoth));
    for (const b of $('gHandSeg').children) { const on = b.dataset.v === (S.opts.gHand === 'L' ? 'L' : 'R'); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
    $('gtrBtn').hidden = !gtr;
    $('levelWrap').hidden = gtr;
    const lv = S.opts.level || 'full';
    $('levelLbl').textContent = { full: 'Full song', hard: 'Hard', medium: 'Medium', easy: 'Easy' }[lv];
    for (const b of $('levelPop').querySelectorAll('[data-level]')) b.classList.toggle('on', b.dataset.level === lv);
    $('ghostVol').value = S.opts.ghostVol || 0;
    $('ghostVolOut').textContent = S.opts.ghostVol ? S.opts.ghostVol + '%' : 'Off';
    $('levelSave').disabled = lv === 'full' || !S.song;
    $('levelSave').title = lv === 'full' ? 'Pick Hard, Medium or Easy first: then this saves that version as a song of its own, without the ghost notes' : 'Save this easier version as a song of its own, without the ghost notes: check it over in the note editor, then play it or make a video of it like any other song';
    fillParts();
    if (!P.Input.mic.on) $('micBtn').title = gtr ? 'Listen to your guitar (choose the input with the arrow)' : 'Listen to your piano (choose the microphone with the arrow)';
    $('fitLbl').textContent = gtr ? 'Fit frets' : 'Fit keys';
    $('fitBtn').title = gtr ? 'Show only the frets this song uses. Click again for the whole neck' : 'Fit the keyboard to this song (its lowest to highest note, plus 3 keys either side). Click again for all 88 keys';
    $('optNamesLbl').textContent = gtr ? 'Show string names on the notes' : 'Show note names';
    $('optOtherRow').hidden = gtr;
    if (gtr && S.gtr) {
      for (const b of $('gViewSeg').children) { b.classList.toggle('on', b.dataset.v === S.gtr.view); b.setAttribute('aria-checked', b.dataset.v === S.gtr.view); }
      const name = P.Guitar.tuningName(S.gtr.tuning);
      $('gtrBtn').title = 'Guitar setup (now ' + (name === 'Custom' ? P.Guitar.tuningLetters(S.gtr.tuning) : name) + (S.gtr.capo ? ', capo ' + S.gtr.capo : '') + '): tuning, capo, the tuner, plugging in and hearing yourself';
    } else if (gtr) {
      const t = S.opts.gTuning || P.Guitar.TUNINGS[0].notes, name = P.Guitar.tuningName(t);
      $('gtrBtn').title = 'Guitar setup (now ' + (name === 'Custom' ? P.Guitar.tuningLetters(t) : name) + '): tuning, capo, the tuner, plugging in and hearing yourself';
    }
    if (P.GuitarPanel) P.GuitarPanel.refresh();
  }

  // The part menu: a Guitar Pro file holds several parts (lead, rhythm, bass...); play any of them
  // The parts to offer: on the guitar its guitar and bass parts; on the piano every part (keys, vocals, and the
  // guitars too, to play them on the keys). The open part is always offered.
  function partList() {
    const gp = S.baseSong && S.baseSong.gp;
    if (!gp) return [];
    const gtr = S.instrument === 'guitar';
    return gp.parts.filter((p) => !gtr || p.stringed !== false || p.index === gp.part).map((p) => ({
      index: p.index,
      label: p.name + (p.bass ? ' (bass)' : !gtr && p.stringed !== false ? ' (guitar)' : gtr && p.stringed === false ? ' (no tab)' : ''),
    }));
  }
  function fillParts() {
    const sel = $('partSel');
    const list = partList();
    sel.hidden = list.length < 2;
    if (!sel.hidden) {
      sel.innerHTML = list.map((p) => `<option value="${p.index}">${esc(p.label)}</option>`).join('');
      sel.value = String(S.baseSong.gp.part);
    }
    if (P.ScorePage) P.ScorePage.fillParts();
  }
  async function setPart(index) {
    const b = S.baseSong;
    if (!b || !b.gp || !b.source || +index === b.gp.part) return;
    const song = P.GuitarPro.read(b.source.bytes, +index);
    const t = S.time, key = S.songKey;
    if (/^lib:/.test(key)) P.Library.setTrack(key.slice(4), +index).catch((e) => console.error(e));
    try { await loadSong(song, $('songTitle').textContent, key, S.instrument); } catch (err) { showToast(esc(err.message), 6000); return; }
    seekTo(Math.min(t, S.song.duration));
    showToast('Now playing the ' + esc(b.gp.parts.find((p) => p.index === +index).name) + ' part.', 2500);
  }

  // ------------------------------------------------------------ microphone / plugged-in guitar
  let midiSeen = new Set(); // (MIDI inputs connected so far: a new one turns the mic off)
  async function startMic() {
    await P.Input.enableMic({ deviceId: S.opts.micDevice, channel: S.opts.micChannel });
    $('micLbl').textContent = 'Listening';
    $('micBtn').classList.add('on');
    if (P.InputMenu) P.InputMenu.label(); // say which input it's listening to
    applyMonitor();
  }
  function stopMic() {
    P.Input.disableMic();
    $('micLbl').textContent = 'Mic off';
    $('micBtn').classList.remove('on');
    $('micBtn').title = S.instrument === 'guitar' ? 'Listen to your guitar (choose the input with the arrow)' : 'Listen to your piano (choose the microphone with the arrow)';
    $('micMeter').firstElementChild.style.width = '0';
  }
  // Hearing a plugged-in guitar through Karambit (guitar only, when chosen)
  function applyMonitor() {
    P.Input.setMonitor(S.instrument === 'guitar' && S.opts.gMonitor ? { tone: S.opts.gTone, volume: S.opts.gMonVol } : null);
  }

  function finishSong(song, base) {
    if (!song.notes.length) {
      throw new Error(S.instrument === 'guitar'
        ? (base.chordOnly ? "None of this sheet's chords could be found on the guitar." : "None of this song's notes fit on a guitar in this tuning.")
        : 'This file has no notes to play.');
    }
    song.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    song.title = base.title;
    song.duration = Math.max(...song.notes.map((n) => n.start + n.dur));
    song.maxDur = Math.max(...song.notes.map((n) => n.dur));
    return song;
  }

  // The sheet strip's size: drawn at sheetScale (dragging the bar under it), or tucked away (sheetMin)
  const SCALE_MIN = 0.35, SCALE_MAX = 1.6;
  // the guitar tab keeps its own size (it is much shorter than sheet music, so it shrinks less)
  const scaleKey = () => (S.instrument === 'guitar' ? 'tabScale' : 'sheetScale');
  const scaleMin = () => (S.instrument === 'guitar' ? 0.7 : SCALE_MIN);
  const sheetScaleNow = () => Math.max(scaleMin(), Math.min(SCALE_MAX, S.opts[scaleKey()] || 1));
  // the tab strip's height: alphaTab's drawing of the file's tab, or Karambit's own
  // (in the chords view the file's tab gets a row of chord names under it)
  const CHORD_LANE = 30;
  const chordLane = () => !!(S.instrument === 'guitar' && S.gtr && S.gtr.view === 'chords' && S.song && S.song.tabSong);
  const tabNat = () => (!$('atStrip').hidden && P.AtStrip.ready ? P.AtStrip.naturalHeight() + (chordLane() ? CHORD_LANE : 0) : P.TabStrip.naturalHeight(S));
  function sizeSheet() {
    const wrap = $('sheetWrap'), bar = $('sheetBar');
    const on = !!(S.opts.sheet && S.song);
    bar.hidden = !on;
    wrap.classList.toggle('min', on && !!S.opts.sheetMin);
    bar.classList.toggle('min', !!S.opts.sheetMin);
    const tab = S.instrument === 'guitar';
    $('sheetMinBtn').textContent = S.opts.sheetMin ? (tab ? 'Show tab ▾' : 'Show sheet music ▾') : (tab ? 'Hide tab ▴' : 'Hide sheet ▴');
    $('sheetMinBtn').title = S.opts.sheetMin ? 'Bring the ' + (tab ? 'tab' : 'sheet music') + ' back' : 'Hide the ' + (tab ? 'tab' : 'sheet music') + ' (it stays ready to bring back)';
    const s = sheetScaleNow();
    if (tab) {
      const nat = S.song ? tabNat() : 0;
      wrap.style.height = nat ? Math.round(nat * s) + 'px' : '';
      return;
    }
    P.Sheet.setScale(s);
    const nat = P.Sheet.ready ? P.Sheet.naturalHeight : 0;
    wrap.style.height = nat ? Math.round(nat * s) + 'px' : '';
  }
  function setSheetMin(min) {
    S.opts.sheetMin = !!min;
    saveOpts();
    sizeSheet();
  }
  function wireSheetBar() {
    const bar = $('sheetBar');
    let drag = null;
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      if (S.opts.sheetMin) return;
      const nat = S.instrument === 'guitar' ? tabNat() : P.Sheet.naturalHeight;
      if (!nat) return;
      drag = { y: e.clientY, h: nat * sheetScaleNow(), nat };
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
      e.preventDefault();
    });
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const maxH = Math.max(80, window.innerHeight * 0.75);
      const h = Math.max(40, Math.min(maxH, drag.h + e.clientY - drag.y));
      S.opts[scaleKey()] = Math.max(scaleMin(), Math.min(SCALE_MAX, h / drag.nat));
      sizeSheet();
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      bar.classList.remove('dragging');
      saveOpts();
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    bar.addEventListener('dblclick', (e) => {
      if (e.target.closest('button') || S.opts.sheetMin) return;
      S.opts[scaleKey()] = 1;
      saveOpts();
      sizeSheet();
    });
    $('sheetMinBtn').onclick = () => { setSheetMin(!S.opts.sheetMin); $('sheetMinBtn').blur(); };
  }

  // The sheet music without the staves of the parts turned off (null: all of it).
  // { xml, staves: the places in song.staffMap of the staves kept, in the order drawn }
  P.sheetView = (song) => {
    const hs = song.handStaves, map = song.staffMap;
    if (!hs || !map || S.instrument !== 'piano' || !song.xml) return null;
    const on = new Set();
    for (const [h, gs] of Object.entries(hs)) if (S.play.has(h)) gs.forEach((g) => on.add(g));
    if (!on.size || on.size === map.length) return null;
    const keep = map.map((_, g) => on.has(g));
    let pi = -1;
    const removed = new Set();
    let xml = song.xml.replace(/<part\s[^>]*>[\s\S]*?<\/part>/g, (part) => {
      pi++;
      const gs = map.map((m, g) => (m.part === pi ? g : -1)).filter((g) => g >= 0);
      const kept = gs.filter((g) => keep[g]);
      if (!kept.length) { removed.add((/<part\s+id="([^"]*)"/.exec(part) || [])[1]); return ''; }
      if (kept.length < gs.length && gs.length === 2 && P.Export) return P.Export.keepStaff(part, map[kept[0]].staff);
      return part;
    });
    xml = xml.replace(/<score-part\b[^>]*id="([^"]*)"[^>]*>[\s\S]*?<\/score-part>/g, (sp, id) => (removed.has(id) ? '' : sp));
    return { xml, staves: map.map((_, g) => g).filter((g) => keep[g]) };
  };

  async function loadSheet() {
    const wrap = $('sheetWrap');
    wrap.classList.toggle('hidden', !S.opts.sheet);
    const tab = S.instrument === 'guitar';
    $('sheet').hidden = tab;
    // the guitar: the file's own tab with all its markings (drawn by alphaTab) when the notes are where the file
    // puts them, else Karambit's simple tab (the notes moved to another tuning or capo, chord sheets, MIDI)
    const full = tab && S.song && S.opts.sheet && P.AtStrip.applies(S);
    $('atStrip').hidden = !full || !P.AtStrip.ready;
    $('tabStrip').hidden = !tab || (full && P.AtStrip.ready && !chordLane());
    sizeSheet();
    $('sheetMsg').textContent = '';
    if (tab && full) {
      // (alphaTab only draws into something on screen: it draws unseen, then takes over from the simple tab)
      const host = $('atStrip');
      if (!P.AtStrip.ready) { host.style.visibility = 'hidden'; host.hidden = false; }
      const ok = await P.AtStrip.load(S);
      host.style.visibility = '';
      const still = S.instrument === 'guitar' && P.AtStrip.applies(S);
      host.hidden = !(ok && still);
      $('tabStrip').hidden = ok && still && !chordLane();
      sizeSheet();
    }
    if (!S.song || !S.opts.sheet || tab) return; // Karambit's own tab strip is drawn every frame
    if (!S.song.xml) {
      $('sheet').innerHTML = '';
      $('sheetMsg').textContent = S.song.chordOnly ? 'A chord sheet has no sheet music: its chords fall onto the keys below.' : "Sheet music couldn't be written for this MIDI file.";
      return;
    }
    $('sheetMsg').textContent = 'Drawing sheet music…';
    try {
      await P.Sheet.load($('sheet'), S.song);
      $('sheetMsg').textContent = '';
      sizeSheet();
    } catch (err) {
      console.error(err);
      $('sheetMsg').textContent = "This score couldn't be drawn, but you can still play it below.";
    }
  }

  // Full 88 keys, or (Fit) the song's lowest and highest notes plus 3 keys either side.
  function computeRange() {
    $('fitBtn').classList.toggle('on', !!S.opts.fit);
    if (S.instrument === 'guitar' && S.gtr) {
      // (the mic's "any note" listener looks over the whole neck)
      S.range = { lo: Math.min(...S.gtr.tuning) + S.gtr.capo, hi: Math.max(...S.gtr.tuning) + S.gtr.frets };
      return;
    }
    if (!S.opts.fit || !S.song) { S.range = { lo: 21, hi: 108 }; return; }
    let lo = Math.max(21, Math.min(...S.song.notes.map((n) => n.midi)) - 3);
    let hi = Math.min(108, Math.max(...S.song.notes.map((n) => n.midi)) + 3);
    if (P.isBlack(lo)) lo--; // keyboard edges must be white keys
    if (P.isBlack(hi)) hi++;
    S.range = { lo, hi };
  }

  const PC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const PC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  function powerChord(notes, flats) {
    if (notes.length < 2) return null;
    const pcs = [...new Set(notes.map((n) => n.midi % 12))];
    const root = Math.min(...notes.map((n) => n.midi)) % 12;
    // (root and 5th, or a bare octave: a riff in octaves is played over with its power chord)
    const octave = pcs.length === 1 && new Set(notes.map((n) => n.midi)).size > 1;
    if (!octave && (pcs.length !== 2 || !pcs.includes((root + 7) % 12))) return null;
    const name = (flats ? PC_FLAT : PC_SHARP)[root];
    return { symbol: name + '5', full: name + ' power chord', rootPc: root, sym: '5', bassPc: root };
  }

  // All notes sounding at time t (just started or still held), named as a chord if they form one.
  // hand: only that hand's notes ('L' or 'R'), or both when left out.
  function chordAt(t, hand) {
    const notes = S.song.notes.filter((n) => (hand ? n.hand === hand : !P.isMelody(n.hand)) && n.start <= t + 0.04 && n.start + n.dur > t + 0.05);
    // Unspelled (MIDI) notes are named to suit the key: flats in flat keys, and for chords borrowed from a flat side (♭VI, ♭VII...)
    const key = S.musicKey;
    let chord = P.chordName(notes, key && key.fifths < 0);
    if (chord && key && key.fifths >= 0 && /^♭/.test(P.romanFor(chord, key))) chord = P.chordName(notes, true);
    // on the guitar, a power chord (only the root and its 5th, often doubled an octave up, or an octave) is a chord too: B5
    if (!chord && S.instrument === 'guitar') chord = powerChord(notes, key && key.fifths < 0);
    return chord ? { chord, midis: [...new Set(notes.map((n) => n.midi))], hands: new Set(notes.map((n) => n.hand)), time: t } : null;
  }

  // Every point where the harmony changes, for the chord labels beside the falling notes.
  // The harmony of both hands together goes on the left (beside the left hand); a chord the right hand
  // plays by itself also gets its own label on the right of its keys.
  function buildChords() {
    S.chords = [];
    if (S.song.chordList) {
      // a chord sheet (or the chords view): the chords are already known
      S.chords = S.song.chordList.map((c) => ({ time: c.time, chord: { ...(c.chord || {}), symbol: P.Guitar.nice(c.name) }, midis: [], side: 'left', numeral: c.chord ? P.romanFor(c.chord, S.shapeKey || S.musicKey) : '' }));
      return;
    }
    const notes = S.song.notes;
    const twoHands = notes.some((n) => n.hand === 'L') && notes.some((n) => n.hand === 'R');
    const changes = (hand, keep, side) => {
      let lastSym = null, lastT = -1, lastPcs = null;
      for (const n of notes) {
        if (hand ? n.hand !== hand : P.isMelody(n.hand)) continue;
        if (n.start - lastT < 0.04) continue;
        lastT = n.start;
        const c = chordAt(n.start, hand);
        // (a power chord made of the chord just before's own notes goes on with that chord: C and G in a C chord)
        if (c && c.chord.sym === '5' && lastPcs && c.midis.every((m) => lastPcs.has(m % 12))) continue;
        const sym = c ? c.chord.symbol : null;
        if (c && sym !== lastSym && keep(c)) S.chords.push({ ...c, side, numeral: P.romanFor(c.chord, S.musicKey) });
        if (c) lastPcs = c.chord.sym === '5' ? null : new Set(c.midis.map((m) => m % 12));
        lastSym = sym;
      }
    };
    if (!twoHands) { changes(null, () => true, 'left'); return; }
    // (harmony made by the right hand alone is the right hand's chord: it's labelled on the right only)
    changes(null, (c) => c.hands.has('L'), 'left');
    changes('R', () => true, 'right');
    S.chords.sort((a, b) => a.time - b.time);
  }

  function rebuildSteps() {
    const steps = [];
    let cur = null;
    for (const n of S.song.notes) {
      if (!S.isActive(n)) continue;
      if (cur && n.start - cur.time < 0.04) cur.notes.push(n);
      else { cur = { time: n.start, notes: [n] }; steps.push(cur); }
    }
    S.steps = steps;
  }

  // ------------------------------------------------------------ sustain pedal
  // With "Pedal" on (piano), the notes Karambit plays ring on after the key is let go, until the pedal comes up:
  // as the file marks it (MIDI or MusicXML), else lifted and pressed again at each change of harmony and each
  // bar line, so chords don't smear into each other. A key struck again cuts its own ringing note, like a piano.
  const pedalOn = () => !!S.opts.pedal && S.instrument === 'piano';
  function pedalSpans(song) {
    if (song._pedSpans) return song._pedSpans;
    let spans = song.pedal && song.pedal.length ? song.pedal : null;
    if (!spans) {
      // pressed just after each change (legato pedalling): a note let go right at the change isn't caught
      const base = [...new Set((song.bars || []).concat((S.chords || []).filter((c) => c.side !== 'right').map((c) => c.time)).map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
      // ...and wherever the bass steps lower than it has been since the last change (a new bass note; the
      // upper notes of a broken-chord bass don't count)
      const lh = song.notes.filter((n) => n.hand === 'L');
      const bass = lh.length ? lh : song.notes.filter((n) => n.midi < 60);
      const cuts = base.slice();
      let k = 0, floor = Infinity;
      for (const n of bass) {
        while (k < base.length && base[k] <= n.start + 0.05) { k++; floor = Infinity; }
        if (n.midi < floor) {
          if (floor !== Infinity) cuts.push(Math.round(n.start * 1000) / 1000);
          floor = n.midi;
        }
      }
      cuts.sort((a, b) => a - b);
      spans = cuts.map((t, i) => [t + 0.06, i + 1 < cuts.length ? cuts[i + 1] : t + 4]).filter(([a, b]) => b > a);
    }
    song._pedSpans = spans;
    return spans;
  }
  // the pedal stretch that holds song time t, if any
  function spanAt(spans, t) {
    let lo = 0, hi = spans.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (spans[mid][1] <= t) lo = mid + 1;
      else if (spans[mid][0] > t) hi = mid - 1;
      else return spans[mid];
    }
    return null;
  }
  // how long (song seconds) a note sounds with the pedal: to the pedal's lift if it's down when the key comes up,
  // cut short by the same key struck again
  function pedalDur(n) {
    if (!pedalOn() || !S.song) return n.dur;
    if (n._pedDur == null || n._pedFor !== S.song._pedSpans) {
      const list = S.song.notes, spans = pedalSpans(S.song), next = new Map();
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i], e = m.start + m.dur, sp = spanAt(spans, e);
        let end = sp ? Math.max(e, sp[1]) : e;
        const again = next.get(m.midi);
        if (again != null && again < end) end = Math.max(e, again);
        m._pedDur = Math.min(end, e + 10) - m.start;
        m._pedFor = spans;
        next.set(m.midi, m.start);
      }
      if (n._pedDur == null) return n.dur; // (not one of the song's notes)
    }
    return n._pedDur;
  }
  // a key you let go of (computer keys) with the pedal on: rings on to the pedal's next lift (seconds from now)
  function pedalRing() {
    if (!S.song || !S.playing) return 3;
    const sp = spanAt(pedalSpans(S.song), S.time);
    return sp ? Math.min(6, (sp[1] - S.time) / S.tempo) : 0;
  }

  function seekTo(t, keepSound) {
    S.time = t;
    if (!keepSound) P.Synth.stopAll();
    const notes = S.song.notes;
    let i = 0;
    while (i < notes.length && notes[i].start < t) i++;
    S.audioCursor = i;
    const gh = S.song.ghosts || [];
    let k = 0;
    while (k < gh.length && gh[k].start < t) k++;
    S.ghostCursor = k;
    for (const n of notes) { n.hit = n.start < t - 1e-6; n.state = null; n.heard = false; n.wrongAt = n.missAt = 0; }
    S.stepIdx = 0;
    while (S.stepIdx < S.steps.length && S.steps[S.stepIdx].time < t - 1e-6) S.stepIdx++;
    S.waiting = false;
    S.finished = false;
  }

  // ------------------------------------------------------------ dragging the sheet music or tab sideways moves through the song
  // Where song time t sits along the strip shown (in screen pixels; only differences matter)
  function stripX(t) {
    if (S.instrument === 'guitar') {
      if (!$('atStrip').hidden && P.AtStrip.ready) { const x = P.AtStrip.scrollAt(S, t); return x == null ? null : x * sheetScaleNow(); }
      return $('tabStrip').hidden ? null : t * 150 * sheetScaleNow();
    }
    const x = P.Sheet.ready ? P.Sheet.scrollAt(t) : null;
    return x == null ? null : x * P.Sheet.scale;
  }
  function wireStripDrag() {
    const wrap = $('sheetWrap');
    let drag = null;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !S.song || (P.LyricsEditor && P.LyricsEditor.open)) return;
      const t0 = Math.min(S.time, S.song.duration); // after the end the clock runs on a little: start from the last note
      const x = stripX(t0);
      if (x == null) return;
      drag = { id: e.pointerId, x: e.clientX, X: x, t: t0, moved: false, wasPlaying: S.playing };
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved) {
        if (Math.abs(dx) < 5) return; // a click, so far
        drag.moved = true;
        try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
        wrap.classList.add('scrubbing');
        if (S.playing) togglePlay(); // hold still while dragging
      }
      // like sliding the paper: drag left to go forward. Walk from where we are to the time under the new spot
      // (walking, not jumping, so repeats are passed through in the order they're played)
      const target = drag.X - dx;
      let t = drag.t;
      const dir = target > stripX(t) ? 1 : -1;
      const first = Math.min(0, firstNoteTime() - LEAD_IN * S.tempo); // back as far as Restart goes (the count-in before the first note)
      for (let k = 0; k < 6000; k++) {
        const nt = t + 0.02 * dir;
        if (nt < first || nt > S.song.duration) break;
        const nx = stripX(nt);
        if (nx == null || (nx - target) * dir > 0) break;
        t = nt;
      }
      // walk on from here next time, keeping whatever distance wasn't covered yet (a bar line, a gap)
      drag.t = t;
      drag.X = stripX(t);
      drag.x = e.clientX + (target - drag.X);
      seekTo(t);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (!d.moved) return;
      wrap.classList.remove('scrubbing');
      if (d.wasPlaying && !S.playing) togglePlay();
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
  }

  function firstNoteTime() { return S.song.notes.length ? S.song.notes[0].start : 0; }

  function restart() {
    if (!S.song) return;
    seekTo(firstNoteTime() - LEAD_IN * S.tempo);
    S.stats = { hits: 0, wrong: 0, missed: 0 };
  }

  // ------------------------------------------------------------ judging the player
  const sameNote = (a, b) => (S.opts.octave ? (a - b) % 12 === 0 : a === b);

  // Returns true if this key press was a right note.
  function judge(midi) {
    if (!S.song || S.mode === 'listen') return true;
    if (S.mode === 'wait') {
      const step = S.currentStep;
      if (!step) return false;
      if ((step.time - S.time) / S.tempo > EARLY) return false;
      const target = step.notes.find((n) => !n.hit && sameNote(midi, n.midi));
      if (!target) return step.notes.some((n) => sameNote(midi, n.midi)); // re-pressing a done note isn't wrong
      for (const n of step.notes) if (n.midi === target.midi) { n.hit = true; n.heard = true; }
      S.stats.hits++;
      // on the guitar a strummed chord counts once most of its strings are heard (the mic rarely hears every one)
      const need = S.instrument === 'guitar' ? chordNeed(step.notes.length) : step.notes.length;
      if (step.notes.filter((n) => n.hit).length >= need) {
        const now = performance.now();
        for (const n of step.notes) { if (!n.hit) n.missAt = now; n.hit = true; } // strings of the chord not heard flash red
        S.stepIdx++;
        S.waiting = false;
      }
      return true;
    }
    // play-along: closest not-yet-played matching note within the window
    const win = FLOW_WIN * S.tempo;
    const now = S.time - (S.instrument === 'guitar' ? (S.opts.gLatency || 0) / 1000 : 0) * S.tempo; // the input's delay, measured or set by the player
    let best = null;
    for (let i = S.stepIdx; i < S.steps.length && S.steps[i].time <= S.time + win; i++) {
      for (const n of S.steps[i].notes) {
        if (n.hit || !sameNote(midi, n.midi) || Math.abs(n.start - now) > win) continue;
        if (!best || Math.abs(n.start - now) < Math.abs(best.start - now)) best = n;
      }
    }
    if (!best) {
      // the rest of a strum whose chord already counted (or a note played twice) isn't a wrong note
      for (let i = Math.max(0, S.stepIdx - 4); i < S.steps.length && S.steps[i].time <= S.time + win; i++) {
        for (const n of S.steps[i].notes) if (n.hit && sameNote(midi, n.midi) && Math.abs(n.start - now) <= win) { n.heard = true; return true; }
      }
      return false;
    }
    best.hit = true;
    best.heard = true;
    best.state = 'hit';
    S.stats.hits++;
    if (S.instrument === 'guitar') {
      const st = S.steps.find((x) => x.notes.includes(best));
      if (st && st.notes.filter((n) => n.hit).length >= chordNeed(st.notes.length)) {
        const now = performance.now();
        for (const n of st.notes) { if (!n.hit) n.missAt = now; n.hit = true; }
      }
    }
    return true;
  }

  // How many notes of a chord must be heard for it to count (guitar): all of 1-2, then over half
  function chordNeed(n) { return n >= 3 ? Math.max(2, Math.ceil(n * 0.5)) : n; }

  // Recent notes the app heard, for troubleshooting: PIANO.state.events
  S.events = [];
  function logEvent(midi, source, result) {
    const step = S.currentStep;
    S.events.push({
      at: new Date().toISOString().slice(11, 23), note: P.noteName(midi), source, result,
      mode: S.mode, playing: S.playing, songTime: +S.time.toFixed(2),
      wanted: step ? step.notes.filter((n) => !n.hit).map((n) => P.noteName(n.midi)).join('+') : '',
      mic: source === 'mic' && P.Input.mic.lastHit ? P.Input.mic.lastHit : undefined,
    });
    if (S.events.length > 200) S.events.shift();
  }

  // Show a note on the keyboard: 'good' (green), 'bad' (red) or 'heard' (purple, not judged).
  function showKey(midi, kind, source) {
    if (source === 'mic' || source === 'mic-any') S.keyFx.set(midi, { kind, until: performance.now() + 350 });
    else S.held.set(midi, kind);
  }

  // source: 'keys' | 'midi' | 'mic' (a note the song expects, heard by the mic)
  //       | 'mic-any' (any other note the mic picked out, right or wrong)
  function noteStrum() {
    if (S.instrument !== 'guitar' || !S.song) return;
    const st = S.strumTimes;
    if (st.length && Math.abs(S.time - st[st.length - 1]) < 0.08 * S.tempo) return;
    st.push(S.time);
    if (st.length > 64) st.shift();
  }
  // A MIDI keyboard heard through Karambit (Hear it through Karambit, in the menu by the Mic button): its keys
  // play Karambit's sound, so it comes out of the computer's headphones. The keyboard's sustain pedal holds them.
  const midiDown = new Set(), midiSustained = new Set();
  let midiPedal = false;
  function midiPedalChange(down) {
    midiPedal = down;
    if (down) return;
    for (const m of midiSustained) if (!midiDown.has(m)) P.Synth.noteOff(m);
    midiSustained.clear();
  }
  function setMidiSound(on) {
    S.opts.midiSound = !!on;
    saveOpts();
    if (!on) { for (const m of new Set([...midiDown, ...midiSustained])) P.Synth.noteOff(m); midiSustained.clear(); }
  }

  function onNoteOn(midi, vel, source) {
    if (source === 'keys' && S.opts.mySound) P.Synth.noteOn(midi, vel);
    if (source === 'midi') {
      midiDown.add(midi);
      midiSustained.delete(midi);
      if (S.opts.midiSound) P.Synth.noteOn(midi, vel);
    }
    if (source !== 'mic' && source !== 'mic-any') noteStrum();
    if (P.Theory && P.Theory.onNote(midi, source)) return; // the theory page's practice tools are listening
    const judging = S.song && S.mode !== 'listen' && !S.finished;
    // Playing one of the next notes while stopped (wait mode) starts the song right there.
    if (judging && !S.playing) {
      const step = S.currentStep;
      const starts = S.mode === 'wait' && step && step.notes.some((n) => sameNote(midi, n.midi));
      if (!starts) { showKey(midi, 'heard', source); logEvent(midi, source, 'heard (stopped)'); return; }
      if (S.time < step.time) seekTo(step.time, true);
      S.playing = true;
      updateButtons();
    }
    if (!judging) { showKey(midi, 'heard', source); logEvent(midi, source, 'heard'); return; }
    // A note of the coming chord heard by the "any note" listener before its time isn't a mistake.
    if (source === 'mic-any' && S.currentStep && S.currentStep.notes.some((n) => sameNote(midi, n.midi))) {
      showKey(midi, 'heard', source);
      logEvent(midi, source, 'heard (early)');
      return;
    }
    const wantedBefore = S.currentStep;
    const good = judge(midi);
    logEvent(midi, source, good ? (S.currentStep !== wantedBefore ? 'right, moved on' : 'right') : 'wrong');
    if (!good) { S.stats.wrong++; markWrong(); }
    if (good) octaveMisses = [];
    else if (source === 'mic' || source === 'mic-any') noteOctaveMiss(midi);
    showKey(midi, good ? 'good' : 'bad', source);
  }

  // A wrong note: the notes that were wanted glow red for a moment
  function markWrong() {
    const now = performance.now();
    if (S.mode === 'wait') {
      const st = S.currentStep;
      if (st && (st.time - S.time) / S.tempo <= EARLY) for (const n of st.notes) if (!n.hit) n.wrongAt = now;
      return;
    }
    const win = FLOW_WIN * S.tempo;
    for (let i = S.stepIdx; i < S.steps.length && S.steps[i].time <= S.time + win; i++) {
      for (const n of S.steps[i].notes) if (!n.hit && Math.abs(n.start - S.time) <= win) n.wrongAt = now;
    }
  }

  function onNoteOff(midi, source) {
    if (source === 'keys') P.Synth.noteOff(midi, pedalOn() ? pedalRing() : 0);
    if (source === 'midi') {
      midiDown.delete(midi);
      if (S.opts.midiSound) { if (midiPedal) midiSustained.add(midi); else P.Synth.noteOff(midi); }
    }
    S.held.delete(midi);
  }

  // Notes the microphone should listen for right now
  function micTargets() {
    if (!S.song || S.finished || S.mode === 'listen') return [];
    if (!S.playing && S.mode !== 'wait') return [];
    const out = new Set();
    if (S.mode === 'wait') {
      const step = S.currentStep;
      // while stopped, listen for the first note so playing it starts the song
      if (step && (!S.playing || (step.time - S.time) / S.tempo <= EARLY)) for (const n of step.notes) if (!n.hit) out.add(n.midi);
    } else {
      const win = FLOW_WIN * S.tempo;
      for (let i = S.stepIdx; i < S.steps.length && S.steps[i].time <= S.time + win; i++) {
        for (const n of S.steps[i].notes) if (!n.hit && Math.abs(n.start - S.time) <= win) out.add(n.midi);
      }
    }
    return [...out];
  }

  // ------------------------------------------------------------ main loop
  let last = performance.now();
  const sheetLine = document.querySelector('#sheetWrap .playhead');
  // The red dot beside Speed flashes on every beat while the song plays (a bit bigger on beat 1)
  const dot = $('beatDot');
  let dotWas = '';
  function beatDot() {
    let glow = 0, big = false;
    if (S.song && S.playing && !S.waiting && S.time >= 0) {
      const b = P.GuitarView.beatAt(S, S.time), frac = b.beat - Math.floor(b.beat);
      glow = Math.exp(-frac * 7);
      big = Math.floor(b.beat) === 0;
    }
    const css = glow < 0.02 ? '' : (0.18 + 0.82 * glow).toFixed(2) + '|' + (big ? 1.35 : 1) + '|' + (glow * 8 * (big ? 1.4 : 1)).toFixed(1);
    if (css === dotWas) return;
    dotWas = css;
    if (!css) { dot.style.opacity = dot.style.transform = dot.style.boxShadow = ''; return; }
    const [o, sc, bl] = css.split('|');
    dot.style.opacity = o;
    dot.style.transform = 'scale(' + sc + ')';
    dot.style.boxShadow = '0 0 ' + bl + 'px ' + (bl / 3).toFixed(1) + 'px rgba(255,77,77,0.8)';
  }
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (S.song && S.playing) advance(dt);
    if (P.Input.mic.on) $('micMeter').firstElementChild.style.width = Math.min(100, P.Input.mic.level * 400) + '%';
    P.Renderer.draw(S, now);
    if (S.opts.sheet && S.song && !S.opts.sheetMin) {
      const wrap = $('sheetWrap');
      if (S.instrument === 'guitar') {
        if (!$('atStrip').hidden && P.AtStrip.ready) {
          P.AtStrip.draw(S, wrap.clientWidth * 0.3, sheetScaleNow(), sheetLine);
          if (chordLane()) P.TabStrip.drawLane(S, wrap.clientWidth * 0.3, sheetScaleNow(), P.AtStrip.naturalHeight(), CHORD_LANE);
        } else {
          P.TabStrip.draw(S, wrap.clientWidth * 0.3, sheetScaleNow()); // (evenly spaced in time: already smooth)
          if (sheetLine.style.transform) sheetLine.style.transform = '';
        }
      }
      else P.Sheet.update(S.time, wrap.clientWidth * 0.3, sheetLine);
    }
    if (P.ScorePage.open) P.ScorePage.frame(false);
    updateHud();
    checkBpm();
    beatDot();
    requestAnimationFrame(frame);
  }

  function advance(dt) {
    let next = S.time + dt * S.tempo;
    if (S.mode === 'wait') {
      const step = S.currentStep;
      S.waiting = !!step && next >= step.time;
      if (S.waiting) next = step.time;
    }
    // Sound the notes we pass (everything in Listen mode, the other hand if asked).
    // The guitar's chords view strums each chord in its pattern instead of holding it.
    const strumming = S.instrument === 'guitar' && S.gtr && S.gtr.view === 'chords' && S.song.chordList;
    const notes = S.song.notes;
    const band = !!(P.Band && P.Band.active);
    while (S.audioCursor < notes.length && notes[S.audioCursor].start < next) {
      const n = notes[S.audioCursor++];
      // (in Listen, a Guitar Pro file's band plays your part itself)
      const ghost = S.ghostMine(n);
      const sound = S.hide.has(n.hand) ? false : ghost ? S.opts.ghostVol > 0
        : S.mode === 'listen' ? !band : !S.isActive(n) && (S.opts.other || P.isMelody(n.hand) || !(S.play.has('R') || S.play.has('L')));
      if (!strumming && sound) P.Synth.play(n.midi, pedalDur(n) / S.tempo, ghost ? Math.max(1, Math.round((n.vel || 80) * S.opts.ghostVol / 100)) : n.vel);
      if (S.mode === 'listen') n.hit = true;
    }
    // the other hand (a piano piece on the guitar), when "Hear both" is on
    const gh = S.song.ghosts;
    if (gh) while (S.ghostCursor < gh.length && gh[S.ghostCursor].start < next) {
      const n = gh[S.ghostCursor++];
      if (S.opts.gHearBoth) P.Synth.play(n.midi, n.dur / S.tempo, Math.round((n.vel || 80) * 0.85));
    }
    if (strumming && S.mode === 'listen' && !band) strumBetween(S.time, next);
    S.time = next;

    if (S.mode === 'flow') {
      const win = FLOW_WIN * S.tempo;
      while (S.stepIdx < S.steps.length && S.steps[S.stepIdx].time < S.time - win) {
        for (const n of S.steps[S.stepIdx].notes) if (!n.hit) { n.state = 'missed'; n.missAt = performance.now(); S.stats.missed++; }
        S.stepIdx++;
      }
    }

    if (S.loop.a != null && S.loop.b != null && S.time >= S.loop.b) {
      seekTo(S.loop.a - 1 * S.tempo);
      return;
    }
    if (S.time > S.song.duration + 0.8) {
      S.playing = false;
      S.finished = true;
      updateButtons();
      showToast(finishMessage());
      if (S.mode !== 'listen' && P.SkillPath) {
        const { hits, wrong, missed } = S.stats, total = hits + wrong + missed;
        if (total) P.SkillPath.record(S.songKey, Math.round((hits / total) * 100));
      }
    }
  }

  // Play the strum pattern's strums that fall between song times a and b
  function strumBetween(a, b) {
    const list = S.song.chordList;
    // "as written": the tab's own notes, just as they are
    const tab = S.song.tabSong;
    if (S.gtr.pattern === 'tab' && tab) {
      const ns = tab.notes;
      let lo = 0, hi = ns.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ns[mid].start < a) lo = mid + 1; else hi = mid; }
      for (let i = lo; i < ns.length && ns[i].start < b; i++) P.Synth.play(ns[i].midi, ns[i].dur / S.tempo, ns[i].vel || 80);
      return;
    }
    const barA = P.GuitarView.beatAt(S, a), barB = P.GuitarView.beatAt(S, b);
    for (const bar of barA.barStart === barB.barStart ? [barB] : [barA, barB]) {
      const pat = P.GuitarView.patternAt(S, bar);
      const bl = bar.barLen / bar.beats;
      pat.hits.forEach(([pos, dir], k) => {
        const h = bar.barStart + pos * bl;
        if (!(h > a && h <= b)) return;
        let c = null;
        for (const x of list) if (x.time <= h + 0.01) c = x;
        if (!c || !c.shape || h >= c.time + c.dur + 0.01) return;
        const nextHit = pat.hits[k + 1] ? pat.hits[k + 1][0] : bar.beats;
        const len = ((nextHit - pos) * bl) / S.tempo;
        const ms = c.shape.frets.map((f, i) => (f >= 0 ? S.gtr.tuning[i] + f : null)).filter((m) => m != null);
        const order = dir === 'D' ? ms : ms.slice().reverse().slice(0, Math.max(3, ms.length - 2)); // up-strums catch the top strings
        const t0 = P.Synth.ctx ? P.Synth.ctx.currentTime : 0;
        order.forEach((m, j) => P.Synth.play(m, Math.max(0.15, len * 0.95), dir === 'D' ? 88 - j * 2 : 70, t0 + j * 0.012));
      });
    }
  }

  function finishMessage() {
    const { hits, wrong, missed } = S.stats;
    if (S.mode === 'listen') return 'Done. Switch to "Wait for me" to play it yourself.';
    const total = hits + wrong + missed;
    const acc = total ? Math.round((hits / total) * 100) : 0;
    return `Finished: ${hits} right, ${wrong} wrong${S.mode === 'flow' ? `, ${missed} missed` : ''} (${acc}% accuracy). Press Restart to go again.`;
  }

  // ------------------------------------------------------------ HUD
  let lastHud = '', lastTimer = '';
  const fmtTime = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  function updateHud() {
    let status = '';
    if (!S.song) status = '';
    else if (S.finished) status = 'Finished';
    else if (!S.playing) status = S.mode === 'wait' ? 'Press Play, or play the first note to start' : 'Paused';
    else if (S.mode === 'wait' && S.waiting && S.currentStep) {
      const ns = S.currentStep.notes;
      if (S.instrument === 'guitar' && ns[0].chordRef) status = `Strum <b>${esc(P.Guitar.nice(ns[0].chordRef.name))}</b>`;
      else if (S.instrument === 'guitar') {
        const names = P.Guitar.TUNINGS && S.gtr ? ns.filter((n) => !n.hit && n.str).map((n) => {
          const open = S.gtr.tuning[S.gtr.tuning.length - n.str];
          const f = n.fret - S.gtr.capo;
          return f <= 0 ? `open ${P.Guitar.nice(P.Guitar.pcName(open, false))}` : `${P.Guitar.nice(P.Guitar.pcName(open, false))} string, fret ${f}`;
        }) : [];
        status = `Play <b>${[...new Set(names)].join(' + ')}</b>`;
      } else {
        const left = ns.filter((n) => !n.hit).map((n) => n.name || P.noteName(n.midi));
        status = `Play <b>${[...new Set(left)].join(' + ')}</b>`;
      }
    } else if (S.mode === 'listen') status = 'Listening to the song';

    const { hits, wrong, missed } = S.stats;
    const score = S.song && S.mode !== 'listen' ? `${hits} right · ${wrong} wrong${S.mode === 'flow' ? ` · ${missed} missed` : ''}` : '';
    const key = status + '|' + score;
    if (key !== lastHud) {
      $('status').innerHTML = status;
      $('score').textContent = score;
      lastHud = key;
    }
    if (S.song) {
      const p = Math.max(0, Math.min(1, S.time / S.song.duration));
      $('progress').querySelector('.fill').style.width = p * 100 + '%';
      const timer = fmtTime(Math.max(0, Math.min(S.time, S.song.duration))) + ' / ' + fmtTime(S.song.duration);
      if (timer !== lastTimer) { $('timer').textContent = timer; lastTimer = timer; }
      const band = $('progress').querySelector('.loopband');
      if (S.loop.a != null) {
        const a = S.loop.a / S.song.duration, b = (S.loop.b != null ? S.loop.b : S.time) / S.song.duration;
        band.style.display = 'block';
        band.style.left = a * 100 + '%';
        band.style.width = Math.max(0, b - a) * 100 + '%';
      } else band.style.display = 'none';
    }
  }

  function updateButtons() {
    $('scoreBtn').disabled = !S.song;
    $('playBtn').classList.toggle('playing', S.playing);
    $('playLbl').textContent = S.playing ? 'Pause' : 'Play';
    const armed = S.loop.a != null && S.loop.b == null, looping = S.loop.b != null;
    const lb = $('loopBtn');
    lb.classList.toggle('armed', armed);
    lb.classList.toggle('looping', looping);
    $('loopLbl').textContent = looping ? 'Looping' : armed ? 'Set end' : 'Loop';
    lb.title = looping ? 'Looping this part. Click to stop looping'
      : armed ? 'Now press again where the part ends'
      : 'Practise one part on repeat: press at the start of the part, then at its end';
    fillPartButtons();
    for (const btn of $('handsSeg').children) {
      const on = S.play.has(btn.dataset.v), hid = S.hide.has(btn.dataset.v);
      btn.classList.toggle('on', on);
      btn.classList.toggle('hid', hid);
      btn.setAttribute('aria-pressed', on);
    }
    for (const [id, v] of [['modeSeg', S.mode]]) {
      for (const btn of $(id).children) {
        btn.classList.toggle('on', btn.dataset.v === v);
        btn.setAttribute('aria-checked', btn.dataset.v === v);
      }
    }
  }

  // The song's parts, for the part buttons: the hands it has, then its other instruments
  // The song as it's shown: without the parts hidden completely (for videos and exports)
  function shownSong() {
    if (!S.song || !S.hide.size) return S.song;
    const notes = S.song.notes.filter((n) => !S.hide.has(n.hand));
    return { ...S.song, notes: notes.length ? notes : S.song.notes };
  }
  function songParts() {
    const b = S.baseSong;
    if (!b || !b.notes || b.chordOnly) return [];
    const has = (h) => b.notes.some((n) => (n.hand || 'R') === h);
    const out = [];
    if (has('R')) out.push({ id: 'R', label: 'Right', title: 'The right hand (blue)', cls: 'r' });
    if (has('L')) out.push({ id: 'L', label: 'Left', title: 'The left hand (orange)', cls: 'l' });
    (b.melodies || []).forEach((m, k) => out.push({ id: m.id, label: m.name.length > 20 ? m.name.slice(0, 19) + '…' : m.name, title: m.name, color: P.Renderer.partColor(m.id) }));
    return out;
  }
  let partsShown = '';
  // After S.play is changed from outside (the note editor keeps the parts you had on)
  function refreshParts() {
    if (S.song) { rebuildSteps(); seekTo(S.time); }
    updateButtons();
    loadSheet();
  }
  function fillPartButtons() {
    const parts = songParts();
    const sig = parts.map((p) => p.id + p.label).join('|');
    if (sig === partsShown) return;
    partsShown = sig;
    const one = parts.length < 2;
    $('handsSeg').innerHTML = parts.map((p) => `<button data-v="${p.id}" aria-pressed="true" title="${esc(p.title)}. On: you play it. Off: Karambit plays it for you and its staff leaves the sheet music${p.cls ? '' : '. Click once more to hide it completely (not shown, not heard, not in videos)'}"${one ? ' disabled' : ''}>` +
      `<i class="dot${p.cls ? ' ' + p.cls : ''}"${p.color ? ` style="background:${p.color}"` : ''}></i>${esc(p.label)}</button>`).join('');
  }

  let toastTimer = null;
  function showToast(html, ms = 6000) {
    const t = $('toast');
    t.innerHTML = html;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), ms);
  }

  // ------------------------------------------------------------ volume
  // Speaker button in the toolbar: hover for the slider, click to mute, scroll over it to change the volume.
  function wireVolume() {
    const box = $('volBox'), slider = $('volume'), out = $('volOut');
    const apply = () => {
      const v = S.opts.muted ? 0 : S.opts.volume;
      P.Synth.setVolume(Math.pow(v / 100, 2)); // squared, so the slider feels even to the ear
      slider.value = v;
      out.textContent = v + '%';
      box.dataset.level = v === 0 ? 0 : v < 50 ? 1 : 2;
      $('volBtn').title = S.opts.muted ? 'Muted (click to unmute)' : 'Volume ' + v + '% (click to mute)';
    };
    const set = (v) => {
      S.opts.volume = Math.max(0, Math.min(100, Math.round(v)));
      S.opts.muted = false;
      saveOpts();
      apply();
    };
    slider.oninput = () => set(Number(slider.value));
    slider.onpointerdown = () => box.classList.add('dragging');
    window.addEventListener('pointerup', () => box.classList.remove('dragging'));
    $('volBtn').onclick = () => {
      if (S.opts.muted || S.opts.volume === 0) { S.opts.muted = false; if (!S.opts.volume) S.opts.volume = 60; }
      else S.opts.muted = true;
      saveOpts();
      apply();
      $('volBtn').blur();
    };
    box.addEventListener('wheel', (e) => {
      e.preventDefault();
      set((S.opts.muted ? 0 : S.opts.volume) + (e.deltaY < 0 ? 5 : -5));
    }, { passive: false });
    // arrow keys on the slider mustn't also move through the song
    slider.addEventListener('keydown', (e) => e.stopPropagation());
    apply();
  }

  // ------------------------------------------------------------ library
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function showLibrary(show) {
    $('library').classList.toggle('hidden', !show);
    document.body.classList.toggle('home', !!show); // the toolbar shows only what the home screen needs
    $('libraryBtn').classList.toggle('on', !!show); // (shown selected: pressing it again goes back to the song)
    $('libClose').hidden = !S.song;
    if (show) {
      if (S.playing) togglePlay();
      if (S.opts.level && S.opts.level !== 'full') { // leaving the song puts it back to the full song
        S.opts.level = 'full';
        if (S.song && S.instrument === 'piano') { P.Difficulty.mark(S.song, 'full'); rebuildSteps(); seekTo(S.time); }
        applyInstrumentUI();
      }
      renderLibrary();
    }
  }

  // Search: accents and case ignored, every word typed must appear in the song's name
  const fold = (t) => (t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const matches = (s, q) => { const hay = fold(s.title); return fold(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w)); };

  async function renderLibrary() {
    const list = $('libSongs');
    let songs = [];
    try { songs = await P.Library.list(); } catch (e) { console.error(e); }
    const lost = P.Library.lost;
    $('libLost').hidden = !lost;
    if (lost) $('libLostText').textContent = 'Your ' + (lost.expected ? lost.expected + ' songs are' : 'songs are') + " still saved: Karambit just couldn't open them this time.";
    const create = libView === 'create';
    // piano and guitar songs are kept apart, and the songs made in the note editor have a place of their own
    songs = songs.filter((x) => (create ? !!x.custom : !x.custom && (x.instrument || 'piano') === S.instrument));
    const gtr = !create && S.instrument === 'guitar';
    document.body.classList.toggle('lib-create', create);
    $('libHeading').textContent = create ? 'Your creations' : gtr ? 'Your guitar songs' : 'Your piano songs';
    $('libHint').innerHTML = create
      ? 'Songs you write or fix up in the note editor: start one from nothing with <b>New song</b>, or open a MIDI file (such as a melody from Song-to-melody) with <b>Edit a MIDI file</b>. Copies saved with <b>Save as new</b> land here too.'
      : gtr
      ? 'Import Guitar Pro tabs (.gp, .gpx, .gp5…), chord sheets (.txt, .cho: chords above the words, or ChordPro), MusicXML tabs (.mxl, .musicxml) or guitar MIDI (.mid). Karambit keeps its own copy. You can also drag files onto this window.'
      : 'Import MusicXML (.mxl, .musicxml) or MIDI (.mid) once and it stays here: Karambit keeps its own copy, so you can delete the downloaded file afterwards. You can also drag files onto this window.';
    $('libDemosHead').textContent = gtr ? 'Guitar practice' : 'Practice songs';
    for (const b of $('libInst').children) { const on = create ? b.dataset.v === 'create' : b.dataset.v === S.instrument; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
    const az = S.opts.libSort === 'az';
    document.querySelectorAll('#libSort button').forEach((b) => b.classList.toggle('on', b.dataset.v === (az ? 'az' : 'added')));
    libSongsCache = songs;
    document.querySelector('.lib-cols').classList.toggle('no-songs', !songs.length);
    const query = $('libSearch').value.trim();
    let inFolder = false; // while searching, songs from folders are listed too, with their folder named
    const row = (s) => `
        <div class="lib-row" data-id="${s.id}" draggable="true">
          <span class="badge ${s.kind === 'midi' ? 'midi' : s.kind === 'chords' ? 'gtr chords' : s.instrument === 'guitar' ? 'gtr' : ''}">${s.kind === 'midi' ? 'MIDI' : s.kind === 'chords' ? 'Chords' : (s.instrument === 'guitar' ? 'Tab' : 'Sheet music')}</span>
          <span class="name" title="${esc(s.fileName)}">${esc(s.title)}</span>
          ${inFolder && s.folder ? `<span class="meta">in ${esc(s.folder)}</span>` : ''}
          ${create ? `<button class="del edit" data-edit="${s.id}" title="Open it in the note editor">✎ Edit</button>` : ''}
          <button class="del" data-move="${s.id}" title="Put this song in a folder">Move</button>
          <button class="del" data-rename="${s.id}" title="Change the name">Name</button>
          <button class="del trash" data-del="${s.id}" title="Remove from library" aria-label="Remove from library">${TRASH_SVG}</button>
        </div>`;

    // Folders first, in A-Z order, each with its songs in A-Z order; then the songs not in a folder
    const folders = folderNames(songs);
    const open = openFolders();
    const fbox = $('libFolders');
    fbox.innerHTML = (!folders.length && !newFolderPending ? '<div class="lib-empty lib-folders-empty">No folders yet. Click <b>New folder</b> to keep songs together, like all your Zelda songs.</div>' : '') +
      (newFolderPending ? `<div class="lib-folder-new"><span class="fold-ico">${FOLDER_SVG}</span><input class="rename" data-newfolder placeholder="Folder name, e.g. Zelda" maxlength="60"></div>` : '') +
      folders.map((f) => {
        const inside = songs.filter((s) => s.folder === f).sort(byTitle);
        const isOpen = open.has(f);
        return `<div class="lib-folder${isOpen ? ' open' : ''}" data-folder="${esc(f)}">
          <div class="lib-folder-head" title="${isOpen ? 'Close' : 'Open'} this folder">
            <span class="chev">▸</span><span class="fold-ico">${FOLDER_SVG}</span>
            <span class="fname">${esc(f)}</span>
            <span class="meta">${inside.length} song${inside.length === 1 ? '' : 's'}</span>
            <button class="del" data-frename title="Change the folder's name">Name</button>
            <button class="del trash" data-fdel title="Delete the folder (its songs stay in your library)" aria-label="Delete the folder">${TRASH_SVG}</button>
          </div>
          ${isOpen ? `<div class="lib-folder-songs">${inside.length ? inside.map(row).join('') : '<div class="lib-folder-empty">Empty: drag songs here, or use a song\'s <b>Move</b> button.</div>'}</div>` : ''}
        </div>`;
      }).join('');
    const nf = fbox.querySelector('[data-newfolder]');
    if (nf) wireNameInput(nf, '', async (name) => { newFolderPending = false; if (name) await addFolder(name, newFolderFor); newFolderFor = null; renderLibrary(); });

    const filed = new Set(folders);
    if (query) {
      inFolder = true;
      const found = songs.filter((s) => matches(s, query));
      $('libCount').textContent = found.length + ' of ' + songs.length;
      list.classList.toggle('grouped', false);
      found.sort(az ? byTitle : (a, b) => (b.added || 0) - (a.added || 0));
      list.innerHTML = found.length ? found.map(row).join('') : `<div class="lib-empty">No songs match <b>${esc(query)}</b>.</div>`;
      inFolder = false;
      return;
    }
    songs = songs.filter((s) => !s.folder || !filed.has(s.folder));
    $('libCount').textContent = libSongsCache.length ? (songs.length === libSongsCache.length ? songs.length + (songs.length === 1 ? ' song' : ' songs') : songs.length + ' not in a folder') : '';
    list.classList.toggle('grouped', az && songs.length > 0);
    if (!songs.length && libSongsCache.length) {
      list.innerHTML = '<div class="lib-empty">Every song is in a folder. Drag one here to take it out.</div>';
    } else if (!songs.length && create) {
      list.innerHTML = '<div class="lib-empty">Nothing here yet. Click <b>New song</b> to write one in the piano roll, or <b>Edit a MIDI file</b> to fix up a transcription.</div>';
    } else if (!songs.length) {
      list.innerHTML = gtr
        ? '<div class="lib-empty">Your guitar songs will show up here. Click <b>Import songs</b> or drag a chord sheet, a MusicXML tab or a guitar MIDI file onto this window.</div>'
        : '<div class="lib-empty">Your imported songs will show up here. Click <b>Import songs</b> or drag a MusicXML or MIDI file onto this window.</div>';
    } else if (!az) {
      songs.sort((a, b) => (b.added || 0) - (a.added || 0));
      list.innerHTML = songs.map(row).join('');
    } else {
      // A-Z: grouped under each song's first letter (accents ignored; numbers and symbols under #)
      const letterOf = (t) => {
        const c = (t || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/^[^\p{L}\p{N}]+/u, '').charAt(0).toUpperCase();
        return /[A-Z]/.test(c) ? c : '#';
      };
      songs.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }));
      const groups = new Map();
      for (const s of songs) {
        const l = letterOf(s.title);
        if (!groups.has(l)) groups.set(l, []);
        groups.get(l).push(s);
      }
      const keys = [...groups.keys()].sort((a, b) => (a === '#') - (b === '#') || a.localeCompare(b));
      list.innerHTML = keys.map((l) => `
        <div class="lib-group"><div class="lib-letter-col"><div class="lib-letter">${l}</div></div><div class="lib-group-rows">${groups.get(l).map(row).join('')}</div></div>`).join('');
    }
    if (P.SkillPath && !gtr && !create) P.SkillPath.render($('libSkill'), songs);
    $('libDemos').innerHTML = Object.entries(gtr ? P.Guitar.demos : P.demos).map(([key, d]) => `
      <div class="lib-row" data-demo="${key}">
        ${gtr && /chord/i.test(d.title) ? '<span class="badge gtr chords">Chords</span>' : `<span class="badge${gtr ? ' gtr' : ''}">${gtr ? 'Tab' : 'Sheet music'}</span>`}
        <span class="name">${esc(d.title)}</span>
      </div>`).join('');
  }

  // ------------------------------------------------------------ folders
  // A song's folder is saved with it (entry.folder); the list of folder names, so empty ones stay, in localStorage.
  const TRASH_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
  const FOLDER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
  const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  let libSongsCache = [], newFolderPending = false, newFolderFor = null;
  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') || d; } catch (e) { return d; } };
  const folderKey = () => (libView === 'create' ? 'keyfall.cfolders' : S.instrument === 'guitar' ? 'keyfall.gfolders' : 'keyfall.folders'); // each instrument (and Create) has its own folders
  var libView = localStorage.getItem('keyfall.libView') === 'create' ? 'create' : null; // the Create tab of the library
  const storedFolders = () => readJSON(folderKey(), []);
  const saveFolders = (list) => localStorage.setItem(folderKey(), JSON.stringify([...new Set(list)]));
  const openFolders = () => new Set(readJSON('keyfall.openFolders', []));
  const saveOpen = (set) => localStorage.setItem('keyfall.openFolders', JSON.stringify([...set]));
  const folderNames = (songs) => [...new Set([...storedFolders(), ...songs.map((s) => s.folder).filter(Boolean)])].sort(byName);
  const sameName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

  // Make a folder (or use the one that already has this name) and open it; optionally move a song into it
  async function addFolder(name, songId) {
    const existing = folderNames(libSongsCache).find((f) => sameName(f, name));
    const f = existing || name;
    saveFolders([...storedFolders(), f]);
    const open = openFolders(); open.add(f); saveOpen(open);
    if (songId) await P.Library.setFolder(songId, f);
    return f;
  }
  async function renameFolder(old, name) {
    const f = folderNames(libSongsCache).find((x) => sameName(x, name) && x !== old) || name;
    for (const s of libSongsCache) if (s.folder === old) await P.Library.setFolder(s.id, f);
    saveFolders(storedFolders().filter((x) => x !== old).concat(f));
    const open = openFolders(); if (open.delete(old)) open.add(f); saveOpen(open);
  }
  async function deleteFolder(f) {
    for (const s of libSongsCache) if (s.folder === f) await P.Library.setFolder(s.id, null);
    saveFolders(storedFolders().filter((x) => x !== f));
    const open = openFolders(); open.delete(f); saveOpen(open);
  }
  function startNewFolder(songId) {
    newFolderPending = true;
    newFolderFor = songId || null;
    renderLibrary();
  }

  // A text box for a name: Enter saves, Escape cancels, clicking away saves
  function wireNameInput(input, old, done) {
    input.value = old;
    setTimeout(() => { input.focus(); input.select(); }, 0);
    let finished = false;
    const finish = (save) => { if (finished) return; finished = true; const v = input.value.trim(); done(save && v && v !== old ? v : null); };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation(); // typing here must not play notes or trigger shortcuts
      if (ev.key === 'Enter') finish(true);
      if (ev.key === 'Escape') finish(false);
    });
    input.addEventListener('keyup', (ev) => ev.stopPropagation());
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (ev) => ev.stopPropagation());
  }

  // The Move menu: which folder a song goes in
  function showMoveMenu(btn, id) {
    const menu = $('moveMenu');
    const song = libSongsCache.find((s) => s.id === id);
    if (!song) return;
    const folders = folderNames(libSongsCache);
    menu.innerHTML = `<div class="mm-title">Move "${esc(song.title)}" to</div>` +
      folders.map((f) => `<button data-to="${esc(f)}" ${song.folder === f ? 'disabled' : ''}>${FOLDER_SVG}<span>${esc(f)}</span>${song.folder === f ? '<i>✓</i>' : ''}</button>`).join('') +
      `<button data-newin>＋ <span>New folder…</span></button>` +
      (song.folder ? `<div class="mm-sep"></div><button data-out><span>Take out of "${esc(song.folder)}"</span></button>` : '') +
      `<div class="mm-sep"></div><button data-inst="${S.instrument === 'guitar' ? 'piano' : 'guitar'}"><span>Move to ${S.instrument === 'guitar' ? 'piano' : 'guitar'} songs</span></button>`;
    menu.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
    menu.style.top = (r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
    menu.dataset.song = id;
  }
  function hideMoveMenu() { $('moveMenu').hidden = true; }

  function wireFolders() {
    $('newFolderBtn').onclick = () => startNewFolder(null);
    const menu = $('moveMenu');
    menu.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const id = menu.dataset.song;
      hideMoveMenu();
      if (b.dataset.newin != null) { startNewFolder(id); return; }
      if (b.dataset.inst) {
        await P.Library.setFolder(id, null);
        await P.Library.setInstrument(id, b.dataset.inst);
        showToast(`Moved to your ${b.dataset.inst} songs.`, 2500);
        renderLibrary();
        return;
      }
      if (b.dataset.out != null) await P.Library.setFolder(id, null);
      else if (b.dataset.to) {
        await P.Library.setFolder(id, b.dataset.to);
        const open = openFolders(); open.add(b.dataset.to); saveOpen(open);
      }
      renderLibrary();
    });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('[data-move]')) hideMoveMenu(); }, true);
    window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && !menu.hidden) { hideMoveMenu(); e.stopImmediatePropagation(); } }, true);
    $('library').addEventListener('scroll', hideMoveMenu);

    // Dragging songs onto a folder (or onto the main list, to take them out of their folder)
    const lib = $('library');
    const SONG = 'application/x-karambit-song';
    lib.addEventListener('dragstart', (e) => {
      const r = e.target.closest && e.target.closest('.lib-row[data-id]');
      if (!r) return;
      e.dataTransfer.setData(SONG, r.dataset.id);
      e.dataTransfer.effectAllowed = 'move';
      lib.classList.add('dragging-song');
    });
    lib.addEventListener('dragend', () => { lib.classList.remove('dragging-song'); lib.querySelectorAll('.drop-here').forEach((x) => x.classList.remove('drop-here')); });
    const targetOf = (e) => e.target.closest && (e.target.closest('.lib-folder') || e.target.closest('#libSongs'));
    lib.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes(SONG)) return;
      const t = targetOf(e);
      lib.querySelectorAll('.drop-here').forEach((x) => x !== t && x.classList.remove('drop-here'));
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      t.classList.add('drop-here');
    });
    lib.addEventListener('drop', async (e) => {
      if (!e.dataTransfer.types.includes(SONG)) return;
      const t = targetOf(e);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      const id = e.dataTransfer.getData(SONG);
      const f = t.classList.contains('lib-folder') ? t.dataset.folder : null;
      const song = libSongsCache.find((s) => s.id === id);
      if (!song || (song.folder || null) === f) return renderLibrary();
      await P.Library.setFolder(id, f);
      if (f) { const open = openFolders(); open.add(f); saveOpen(open); }
      renderLibrary();
    });
  }

  // Swap the song's name for a text box; Enter saves, Escape cancels.
  function startRename(row, id) {
    const nameEl = row.querySelector('.name');
    if (nameEl.querySelector('input')) return;
    const old = nameEl.textContent;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename';
    input.value = old;
    nameEl.textContent = '';
    nameEl.appendChild(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const title = input.value.trim();
      if (save && title && title !== old) await P.Library.rename(id, title);
      renderLibrary();
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation(); // typing letters here must not play notes
      if (ev.key === 'Enter') finish(true);
      if (ev.key === 'Escape') finish(false);
    });
    input.addEventListener('keyup', (ev) => ev.stopPropagation());
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (ev) => ev.stopPropagation());
  }

  async function onLibraryClick(e) {
    const mv = e.target.closest('[data-move]');
    if (mv) { e.stopPropagation(); if (!$('moveMenu').hidden && $('moveMenu').dataset.song === mv.dataset.move) hideMoveMenu(); else showMoveMenu(mv, mv.dataset.move); return; }
    const folder = e.target.closest('.lib-folder');
    if (folder && e.target.closest('.lib-folder-head')) {
      const f = folder.dataset.folder;
      if (e.target.closest('[data-fdel]')) {
        const n = libSongsCache.filter((s) => s.folder === f).length;
        if (confirm(`Delete the folder "${f}"?` + (n ? ` Its ${n} song${n === 1 ? '' : 's'} stay in your library.` : ''))) { await deleteFolder(f); renderLibrary(); }
        return;
      }
      if (e.target.closest('[data-frename]')) {
        const nameEl = folder.querySelector('.fname');
        const input = document.createElement('input');
        input.className = 'rename';
        nameEl.textContent = '';
        nameEl.appendChild(input);
        wireNameInput(input, f, async (name) => { if (name) await renameFolder(f, name); renderLibrary(); });
        return;
      }
      if (e.target.closest('input')) return;
      const open = openFolders();
      if (open.has(f)) open.delete(f); else open.add(f);
      saveOpen(open);
      renderLibrary();
      return;
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) {
      e.stopPropagation();
      try {
        const { entry, song } = await P.Library.open(ed.dataset.edit);
        await loadSong(song, entry.title, 'lib:' + entry.id, entry.instrument || 'piano');
        P.NoteEditor.open();
      } catch (err) { console.error(err); showToast("Couldn't open that song: " + esc(err.message), 8000); }
      return;
    }
    const ren = e.target.closest('[data-rename]');
    if (ren) { e.stopPropagation(); startRename(ren.closest('.lib-row'), ren.dataset.rename); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      const row = del.closest('.lib-row');
      const title = row.querySelector('.name').textContent;
      if (!confirm(`Remove "${title}" from your library? The file on your computer isn't affected.`)) return;
      await P.Library.remove(del.dataset.del);
      renderLibrary();
      return;
    }
    const row = e.target.closest('.lib-row');
    if (!row) return;
    P.Synth.ensure();
    try {
      if (row.dataset.demo) {
        const gtr = S.instrument === 'guitar';
        const d = (gtr ? P.Guitar.demos : P.demos)[row.dataset.demo];
        await loadSong(d.load(), d.title, (gtr ? 'gdemo:' : 'demo:') + row.dataset.demo, S.instrument);
      } else if (row.dataset.piece) {
        const { song, title } = await P.SkillPath.loadPiece(row.dataset.piece);
        await loadSong(song, title, 'piece:' + row.dataset.piece, 'piano');
      } else if (row.dataset.id) {
        const { entry, song } = await P.Library.open(row.dataset.id);
        await loadSong(song, entry.title, 'lib:' + entry.id, entry.instrument || 'piano');
      }
    } catch (err) {
      console.error(err);
      showToast("Couldn't open that song: " + esc(err.message), 8000);
    }
  }

  // Import one or more files into the library. If exactly one imports, open it.
  async function importFiles(files) {
    const added = [];
    const problems = [];
    for (const file of files) {
      if (P.GuitarPro && P.GuitarPro.isGuitarPro(file.name)) {
        // a Guitar Pro file is one song; its parts (lead, rhythm, bass...) are switched with the Part menu
        try {
          added.push(await P.Library.add(file));
        } catch (err) {
          console.error(err);
          problems.push(`${esc(file.name)}: ${esc(err.message)}`);
        }
        continue;
      }
      if (/\.(pdf|png|jpe?g|gif|webp|heic|tiff?)$/i.test(file.name)) {
        problems.push(`${esc(file.name)}: scanned sheet music has to be turned into MusicXML first with <a href="https://github.com/Audiveris/audiveris/releases" target="_blank" rel="noopener">Audiveris</a>, then import the .mxl file`);
        continue;
      }
      try {
        added.push(await P.Library.add(file));
      } catch (err) {
        console.error(err);
        problems.push(`${esc(file.name)}: ${esc(err.message)}`);
      }
    }
    if (added.length === 1 && !problems.length) {
      P.Synth.ensure();
      try {
        await loadSong(added[0].song, added[0].entry.title, 'lib:' + added[0].entry.id, added[0].entry.instrument);
      } catch (err) {
        showToast(`Added to your ${added[0].entry.instrument} songs, but it couldn't be opened: ${esc(err.message)}`, 8000);
        showLibrary(true);
      }
      return;
    }
    // imported songs for the other instrument: show that library
    const kinds = new Set(added.map((a) => a.entry.instrument));
    if (kinds.size === 1 && !kinds.has(S.instrument)) setInstrument([...kinds][0]);
    const lines = [];
    if (added.length) lines.push(`Added ${added.length} song${added.length > 1 ? 's' : ''} to your library.` + (kinds.size > 1 ? ' (Some are guitar songs and some piano songs: switch between them at the top.)' : ''));
    if (problems.length) lines.push(`Couldn't import:<br>${problems.join('<br>')}`);
    showToast(lines.join('<br>'), problems.length ? 12000 : 4000);
    showLibrary(true);
  }

  // ------------------------------------------------------------ song info
  // One line under the title (composer, tempo, key, time signature, length); click it for the rest.
  function renderInfo() {
    if (!S.song) return;
    const i = S.song.info || {};
    const bits = [];
    if (i.composer) bits.push(i.composer);
    if (i.part && S.instrument === 'guitar' && !(S.baseSong && S.baseSong.gp && S.baseSong.gp.parts.length > 1)) bits.push(i.part);
    const bpm = bpmNow();
    if (bpm) bits.push((i.tempoText ? i.tempoText + ' ' : '') + '♩ = ' + Math.round(bpm * S.tempo) + (S.tempo !== 1 ? ` (${Math.round(bpm)} at full speed)` : ''));
    if (i.key) bits.push(i.key.replace(/ \(.*\)$/, ''));
    else if (S.musicKey) bits.push(S.musicKey.name + ' (guessed)');
    if (S.gtr && S.gtr.capo) bits.push(`capo ${S.gtr.capo}` + (S.shapeKey && S.shapeKey !== S.musicKey ? `: shapes in ${S.shapeKey.name}` : ''));
    if (i.time) bits.push(i.time.replace(/ \(.*\)$/, ''));
    bits.push(fmtTime(S.song.duration / S.tempo));
    $('songInfo').textContent = bits.join(' · ') + '  ⓘ';
    if (!$('infoPanel').hidden) fillInfoPanel();
  }

  // The tempo where the song is right now (songs can speed up and slow down).
  function bpmNow() {
    const map = S.song && S.song.tempoMap;
    if (!map || !map.length) return S.song && S.song.info ? S.song.info.bpm : 0;
    const t = Math.max(0, S.time);
    let bpm = map[0].bpm;
    for (const m of map) { if (m.t <= t + 1e-6) bpm = m.bpm; else break; }
    return bpm;
  }
  let lastBpmShown = null;
  function checkBpm() {
    const b = S.song ? Math.round(bpmNow() * S.tempo) : null;
    if (b !== lastBpmShown) { lastBpmShown = b; renderInfo(); }
  }

  function fillInfoPanel() {
    const song = S.song, i = song.info || {};
    const rows = [];
    const add = (k, v) => { if (v) rows.push(`<dt>${k}</dt><dd>${esc(v)}</dd>`); };
    add('Title', song.title);
    add('Subtitle', i.subtitle);
    add('Composer', i.composer);
    add('Arranger', i.arranger);
    add('Lyrics', i.lyricist);
    if (i.bpm) {
      const range = i.bpmMax - i.bpmMin > 1 ? ` (goes from ${Math.round(i.bpmMin)} to ${Math.round(i.bpmMax)})` : '';
      const now = bpmNow();
      add('Tempo', (i.tempoText ? i.tempoText + ', ' : '') + Math.round(now) + ' beats per minute here' + range +
        (S.tempo !== 1 ? `. You're practising at ${Math.round(S.tempo * 100)}%: ${Math.round(now * S.tempo)} BPM` : ''));
    } else add('Tempo', "The file doesn't say");
    add('Key', i.key ? i.key + (i.keyChanges ? ', changes during the song' : '') + (S.musicKey && i.keyMode === '' ? `. Probably ${S.musicKey.name}, from the notes` : '')
      : S.musicKey ? `The file doesn't say. Probably ${S.musicKey.name}, worked out from the notes` : "The file doesn't say");
    add('Time signature', i.time ? i.time + (i.timeChanges ? ', changes during the song' : '') : '');
    add('Length', fmtTime(song.duration) + (S.tempo !== 1 ? ` (${fmtTime(song.duration / S.tempo)} at ${Math.round(S.tempo * 100)}%)` : ''));
    add('Bars', String((song.measures || song.bars || []).length || ''));
    const count = (h) => song.notes.filter((n) => n.hand === h).length;
    add('Notes', `${song.notes.length} (right hand ${count('R')}, left hand ${count('L')}${(song.melodies || []).map((m) => `, ${esc(m.name)} ${count(m.id)}`).join('')})`);
    const lo = Math.min(...song.notes.map((n) => n.midi)), hi = Math.max(...song.notes.map((n) => n.midi));
    add('Lowest / highest', P.noteName(lo) + ' to ' + P.noteName(hi));
    if (i.parts && i.parts.length) add('Instruments', i.parts.join(', '));
    add('Copyright', i.rights);
    add('File type', song.source && song.source.kind === 'gp' ? 'Guitar Pro' + (S.instrument === 'piano' && song.xml ? ' (sheet music written from its notes)' : '') : song.autoSheet ? 'MIDI (sheet music written from its notes)' : song.xml ? 'Sheet music (MusicXML)' : 'MIDI');
    const box = $('infoPanel');
    box.innerHTML = `<h3>About this song</h3><dl>${rows.join('')}</dl><button id="infoClose">Close</button>`;
    $('infoClose').onclick = () => (box.hidden = true);
  }

  function toggleInfoPanel() {
    const box = $('infoPanel');
    if (!S.song) return;
    if (!box.hidden) { box.hidden = true; return; }
    fillInfoPanel();
    const r = $('songInfo').getBoundingClientRect();
    box.style.top = Math.round(r.bottom + 8) + 'px';
    box.hidden = false;
  }

  // ------------------------------------------------------------ markers
  // Spots you want to come back to. Saved per song, so they're still there next time.
  function loadMarkers() {
    try { return JSON.parse(localStorage.getItem('keyfall.markers') || '{}')[S.songKey] || []; } catch (e) { return []; }
  }
  function saveMarkers() {
    let all = {};
    try { all = JSON.parse(localStorage.getItem('keyfall.markers') || '{}'); } catch (e) {}
    if (S.markers.length) all[S.songKey] = S.markers; else delete all[S.songKey];
    localStorage.setItem('keyfall.markers', JSON.stringify(all));
  }
  function renderMarkers() {
    const box = $('markers');
    if (!S.song) { box.innerHTML = ''; return; }
    box.innerHTML = S.markers.map((t, i) =>
      `<div class="marker" data-i="${i}" data-n="${i + 1}" style="left:${(t / S.song.duration) * 100}%" title="Marker ${i + 1} at ${fmtTime(t)}. Click to go there, right-click to remove."></div>`).join('');
    $('markGo').disabled = !S.markers.length;
  }
  function addMarker() {
    if (!S.song) return;
    const t = Math.max(firstNoteTime(), Math.min(S.time, S.song.duration));
    if (S.markers.some((m) => Math.abs(m - t) < 0.5)) { showToast('There is already a marker here.', 1500); return; }
    S.markers.push(t);
    S.markers.sort((a, b) => a - b);
    saveMarkers();
    renderMarkers();
    showToast(`Marker ${S.markers.indexOf(t) + 1} added at ${fmtTime(t)}. Press <b>Back to marker</b> (or B) to come back here.`, 3500);
  }
  // The marker just behind where you are now (or the last one, if you're before them all).
  function backToMarker() {
    if (!S.song || !S.markers.length) { showToast('No markers yet. Press <b>Add marker</b> (or M) at a tricky spot.', 3000); return; }
    let i = -1;
    S.markers.forEach((m, j) => { if (m < S.time - 1.5 * S.tempo) i = j; });
    if (i < 0) i = S.markers.length - 1;
    goToMarker(S.markers[i], i);
  }
  function goToMarker(t, i) {
    seekTo(t - 1 * S.tempo, false);
    showToast(`Back to marker ${i + 1} (${fmtTime(t)})`, 1500);
  }

  // ------------------------------------------------------------ microphone calibration
  // Plays middle C a few times and measures how much of the note's lowest part (its fundamental)
  // reaches the microphone. Phone and laptop speakers, and some mics, lose it, which makes a note
  // look like the one an octave up. Knowing that, the listener leans on the note's overtones instead.
  // The guitar has its own: the open 5th string, as low guitar notes are the ones a mic loses most.
  let calib = null;
  const calibKey = () => (S.instrument === 'guitar' ? 'keyfall.weakBelow.gtr' : 'keyfall.weakBelow');
  function loadCalibration() {
    P.Input.mic.weakBelow = +(localStorage.getItem(calibKey()) || 0);
    updateCalibNote();
  }
  // The note to calibrate with, and how to ask for it
  function calibTarget() {
    if (S.instrument !== 'guitar') return { m: 60, ask: 'Play <b>middle C</b> (the key with the red dot) <b>3 times</b>, about a second apart.', name: 'middle C' };
    const t = (S.gtr && S.gtr.tuning) || P.Guitar.TUNINGS[0].notes, capo = (S.gtr && S.gtr.capo) || 0;
    const m = t[Math.min(1, t.length - 1)] + capo;
    const pc = P.Guitar.nice(P.Guitar.pcName(m));
    return { m, ask: `Play the <b>open ${pc} string</b> (${P.noteName(m)}, the 5th string${capo ? ', behind the capo' : ''}) <b>3 times</b>, letting it ring about a second each time.`, name: 'the open ' + pc + ' string' };
  }
  async function startCalibration() {
    if (!P.Input.mic.on) await $('micBtn').onclick();
    if (!P.Input.mic.on) return;
    if (S.playing) togglePlay();
    const tg = calibTarget();
    calib = { strikes: [], heard: [], checking: false, target: tg };
    P.Input.mic.calibNote = tg.m;
    $('calibTitle').textContent = S.instrument === 'guitar' ? 'Calibrate the microphone for your guitar' : 'Calibrate the microphone';
    $('calibText').innerHTML = tg.ask;
    $('calibHeard').textContent = 'Listening…';
    $('calibDone').hidden = true;
    $('calibDots').hidden = false;
    $('calibDots').querySelectorAll('span').forEach((d) => d.classList.remove('done'));
    $('calib').hidden = false;
    P.Input.mic.calib = onCalibStrike;
  }

  function onCalibStrike(notes, probe) {
    if (!calib) return;
    const names = notes.map((n) => P.noteName(n.m));
    if (calib.checking) {
      const ok = notes.some((n) => n.m === calib.target.m);
      $('calibHeard').innerHTML = ok
        ? `Heard <b>${P.noteName(calib.target.m)}</b>, ${calib.target.name}. ✓ All set.`
        : `Heard ${names.length ? '<b>' + names.join(' + ') + '</b>' : 'nothing clear'}. Try once more, or press Done.`;
      return;
    }
    // The note has its 2nd harmonic clearly there; anything else was probably a bump or another key.
    const [a1, a2, a3] = probe;
    const ref = Math.max(a2, a3);
    if (!ref) { $('calibHeard').textContent = "That didn't sound like " + calib.target.name + '. Try again.'; return; }
    calib.strikes.push(20 * Math.log10((a1 + 1e-12) / ref));
    calib.heard.push(names.join(' + ') || '?');
    const dots = $('calibDots').querySelectorAll('span');
    dots.forEach((d, i) => d.classList.toggle('done', i < calib.strikes.length));
    $('calibHeard').textContent = 'Heard ' + calib.heard.join(', ');
    if (calib.strikes.length < 3) return;
    // How far below its overtones the fundamental came through (median of the 3 strikes).
    const r = calib.strikes.slice().sort((x, y) => x - y)[1];
    // Treat the speaker+mic like a filter losing ~12 dB per octave below some pitch, and find that pitch.
    const f0 = 440 * Math.pow(2, (calib.target.m - 69) / 12);
    const weakBelow = r > -6 ? 0 : Math.min(900, Math.round(f0 * Math.pow(2, (-r - 3) / 12)));
    P.Input.mic.weakBelow = weakBelow;
    localStorage.setItem(calibKey(), String(weakBelow));
    updateCalibNote();
    calib.checking = true;
    $('calibDots').hidden = true;
    $('calibText').innerHTML = (weakBelow
      ? `Your speaker or microphone barely carries the deepest part of low notes (below about ${weakBelow} Hz, around ${P.noteName(Math.round(69 + 12 * Math.log2(weakBelow / 440)))}), so Karambit will now recognise them by their overtones.`
      : `Your setup carries ${calib.target.name} fully, so no changes are needed.`) +
      ` Play ${calib.target.name} once more to check.`;
    $('calibHeard').textContent = 'Listening…';
    $('calibDone').hidden = false;
  }

  function endCalibration() {
    calib = null;
    P.Input.mic.calib = null;
    P.Input.mic.calibNote = 0;
    $('calib').hidden = true;
  }

  function updateCalibNote() {
    const w = P.Input.mic.weakBelow, gtr = S.instrument === 'guitar';
    const html = w
      ? `Calibrated${gtr ? ' for the guitar' : ''}: low notes are recognised by their overtones below ${w} Hz. <a href="#" class="calib-reset">Undo</a>`
      : gtr
        ? 'If the wrong octave lights up when you play (low strings especially), calibrate with the open 5th string.'
        : 'If the wrong octave lights up when you play, calibrate with middle C.';
    for (const id of ['calibNote', 'gpCalibNote']) if ($(id)) $(id).innerHTML = html;
    document.querySelectorAll('.calib-reset').forEach((a) => (a.onclick = (e) => {
      e.preventDefault();
      P.Input.mic.weakBelow = 0;
      localStorage.removeItem(calibKey());
      updateCalibNote();
    }));
  }

  // Record what the microphone hears (plus what Karambit made of it) to a file, for troubleshooting.
  let recTimer = null;
  async function toggleRecording() {
    const b = $('recBtn');
    if (P.Input.recording == null) {
      if (!P.Input.mic.on) await $('micBtn').onclick();
      if (!P.Input.mic.on) return;
      P.Input.startRecording(90);
      b.classList.add('armed');
      recTimer = setInterval(() => {
        const t = P.Input.recording;
        if (t == null) return;
        b.textContent = `Stop and save recording (${fmtTime(t)})`;
        if (t >= 90) toggleRecording();
      }, 250);
      showToast('Recording the microphone. Play the notes you want to check, then press <b>Stop and save recording</b> in Settings.', 5000);
      return;
    }
    clearInterval(recTimer);
    b.classList.remove('armed');
    b.textContent = 'Record a mic sample';
    const r = P.Input.stopRecording();
    if (!r) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const save = (blob, name) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    save(r.wav, `karambit-mic-${stamp}.wav`);
    const text = [`Karambit microphone sample, ${new Date().toLocaleString()}`, `Length ${r.seconds.toFixed(1)} s. Calibration: ${P.Input.mic.weakBelow ? 'below ' + P.Input.mic.weakBelow + ' Hz' : 'none'}.`, 'Notes Karambit heard:', ...r.log].join('\r\n');
    save(new Blob([text], { type: 'text/plain' }), `karambit-mic-${stamp}.txt`);
    showToast('Saved the recording to your Downloads folder.', 4000);
  }

  // Right note, wrong octave, again and again without getting anywhere: offer to calibrate.
  let octaveMisses = [], lastOffer = -1e9;
  function noteOctaveMiss(midi) {
    const step = S.currentStep;
    if (!step || !step.notes.some((n) => !n.hit && n.midi !== midi && (n.midi - midi) % 12 === 0)) return;
    const now = performance.now();
    octaveMisses = octaveMisses.filter((t) => now - t < 30000);
    octaveMisses.push(now);
    if (octaveMisses.length >= 3 && now - lastOffer > 120000 && !calib) {
      lastOffer = now;
      octaveMisses = [];
      showToast('The microphone keeps hearing the right note in the wrong octave. <button id="calibOffer" class="primary">Calibrate</button> <button id="calibNo">Not now</button>', 15000);
      $('calibOffer').onclick = () => { $('toast').hidden = true; startCalibration(); };
      $('calibNo').onclick = () => ($('toast').hidden = true);
    }
  }

  // ------------------------------------------------------------ controls
  function togglePlay() {
    if (!S.song) return;
    P.Synth.ensure();
    if (S.finished) restart();
    S.playing = !S.playing;
    if (!S.playing) P.Synth.stopAll();
    updateButtons();
  }

  function wire() {
    $('libraryBtn').onclick = () => { $('libraryBtn').blur(); const open = !$('library').classList.contains('hidden'); if (open && !S.song) return; showLibrary(!open); };
    $('libClose').onclick = () => showLibrary(false);
    wireFolders();
    $('libLostBtn').onclick = () => P.Library.reopen();
    $('libSort').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      S.opts.libSort = b.dataset.v;
      saveOpts();
      renderLibrary();
    };
    const search = $('libSearch');
    search.oninput = () => renderLibrary();
    search.addEventListener('keydown', (e) => { if (e.code === 'Escape' && search.value) { search.value = ''; renderLibrary(); e.stopPropagation(); } });
    $('importBtn').onclick = () => $('fileInput').click();
    $('library').addEventListener('click', onLibraryClick);
    $('fileInput').onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) importFiles(files); };
    // keep the library screen just under the toolbar, whatever its height
    const setToolbarH = () => document.documentElement.style.setProperty('--toolbar-h', document.querySelector('.toolbar').offsetHeight + 'px');
    new ResizeObserver(setToolbarH).observe(document.querySelector('.toolbar'));

    $('playBtn').onclick = togglePlay;
    $('restartBtn').onclick = () => { restart(); updateButtons(); };
    $('modeSeg').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      S.mode = b.dataset.v;
      if (S.song) seekTo(S.time);
      updateButtons();
      b.blur();
    };
    // each part is on (you play it) or off (Karambit plays it for you, and its staff leaves the sheet music)
    $('handsSeg').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const id = b.dataset.v;
      const parts = songParts().map((p) => p.id);
      const hand = id === 'R' || id === 'L';
      if (S.play.has(id)) {
        if (!parts.some((p) => p !== id && S.play.has(p))) { showToast('Keep at least one part on: that’s the one you play.', 3000); return; }
        S.play.delete(id);
      } else if (!hand && !S.hide.has(id)) { // (another instrument goes on to hidden: gone from view, sound and videos)
        S.hide.add(id);
        showToast(esc(b.title.split('.')[0]) + ' is hidden: not shown, not heard, and left out of videos. Click it again to play it yourself.', 4500);
      } else { S.hide.delete(id); S.play.add(id); }
      if (S.song) { rebuildSteps(); seekTo(S.time); }
      updateButtons();
      loadSheet();
      b.blur();
    };
    const setTempo = (pct) => {
      $('tempo').value = pct;
      S.tempo = pct / 100;
      $('tempoOut').textContent = pct + '%';
      const el = $('tempo');
      el.style.setProperty('--fill', ((pct - el.min) / (el.max - el.min)) * 100 + '%');
      renderInfo();
    };
    const setNoteSize = (pct, save) => {
      $('noteSize').value = pct;
      S.opts.noteSize = pct;
      $('noteSizeOut').textContent = pct + '%';
      const el = $('noteSize');
      el.style.setProperty('--fill', ((pct - el.min) / (el.max - el.min)) * 100 + '%');
      if (save) saveOpts();
    };
    $('noteSize').oninput = (e) => setNoteSize(+e.target.value, true);
    $('noteSize').closest('.speed').ondblclick = () => setNoteSize(100, true);
    setNoteSize(S.opts.noteSize || 100, false);
    $('tempo').oninput = (e) => setTempo(+e.target.value);
    $('tempo').closest('.speed').ondblclick = () => setTempo(100);
    setTempo(100);

    // One loop button: press at the start of the part, again at its end, and again to stop looping.
    $('loopBtn').onclick = () => {
      $('loopBtn').blur();
      if (!S.song) return;
      if (S.loop.b != null) { S.loop = { a: null, b: null }; showToast('Stopped looping.', 1500); }
      else if (S.loop.a == null) {
        S.loop = { a: Math.max(firstNoteTime(), S.time), b: null };
        showToast('Loop starts here. Press <b>Set end</b> where the part ends.', 3000);
      } else if (S.time <= S.loop.a + 0.2) {
        showToast('Let the song move past the start first, then press <b>Set end</b>.', 3000);
      } else {
        S.loop.b = S.time;
        seekTo(S.loop.a - S.tempo);
        showToast('Looping this part. Press <b>Looping</b> to stop.', 3000);
      }
      updateButtons();
    };

    $('markAdd').onclick = () => { addMarker(); $('markAdd').blur(); };
    $('markGo').onclick = () => { backToMarker(); $('markGo').blur(); };
    $('markers').addEventListener('contextmenu', (e) => {
      const mk = e.target.closest('.marker');
      if (!mk) return;
      e.preventDefault();
      S.markers.splice(+mk.dataset.i, 1);
      saveMarkers();
      renderMarkers();
      showToast('Marker removed.', 1500);
    });
    $('songInfo').onclick = toggleInfoPanel;
    $('calibBtn').onclick = () => { $('settings').hidden = true; startCalibration(); };
    $('calibCancel').onclick = () => endCalibration(false);
    $('calibDone').onclick = () => endCalibration(true);
    updateCalibNote();
    $('recBtn').onclick = toggleRecording;

    // Hovering the time bar shows the time (and bar) you'd jump to
    const scrub = (e) => {
      const bar = $('progress'), line = bar.querySelector('.scrub-line'), tip = $('scrubTip');
      if (!S.song || !e) { line.hidden = tip.hidden = true; return; }
      const r = bar.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const t = f * S.song.duration;
      let html = fmtTime(t);
      const ms = S.song.measures || [];
      if (ms.length) {
        let lo = 0, hi = ms.length - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ms[mid].start <= t) lo = mid; else hi = mid - 1; }
        html += `<span class="bar">bar ${ms[lo].index + 1}</span>`;
      }
      tip.innerHTML = html;
      line.hidden = tip.hidden = false;
      line.style.left = f * 100 + '%';
      // keep the label inside the window
      const w = tip.offsetWidth;
      tip.style.left = Math.max(w / 2 + 4, Math.min(r.width - w / 2 - 4, f * r.width)) + 'px';
    };
    $('progress').addEventListener('mousemove', scrub);
    $('progress').addEventListener('mouseleave', () => scrub(null));

    $('progress').onclick = (e) => {
      if (!S.song) return;
      const mk = e.target.closest('.marker');
      if (mk) { goToMarker(S.markers[+mk.dataset.i], +mk.dataset.i); return; }
      const r = e.currentTarget.getBoundingClientRect();
      seekTo(((e.clientX - r.left) / r.width) * S.song.duration - S.tempo);
    };

    if (P.InputMenu) P.InputMenu.wire();
    $('micBtn').onclick = async () => {
      if (P.Input.mic.on) { stopMic(); return; }
      try {
        await startMic();
        if (S.opts.other && S.instrument === 'piano') showToast('Tip: with "Play the other hand for me" on, use headphones so the microphone only hears your piano.', 6000);
      } catch (err) {
        showToast("The microphone couldn't start: " + esc(err.message) + '. Check that Karambit is allowed to use it.', 8000);
      }
    };
    // piano or guitar (the toolbar and the library both switch)
    const instClick = (e) => { const b = e.target.closest('button'); if (b) { setInstrument(b.dataset.v); b.blur(); } };
    $('instSeg').onclick = instClick;
    $('libInst').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      libView = b.dataset.v === 'create' ? 'create' : null;
      localStorage.setItem('keyfall.libView', libView || '');
      if (libView) renderLibrary();
      else { const same = b.dataset.v === S.instrument; setInstrument(b.dataset.v); if (same) renderLibrary(); }
      b.blur();
    };
    $('partSel').onchange = () => { setPart($('partSel').value); $('partSel').blur(); };
    $('partSel').addEventListener('keydown', (e) => e.stopPropagation()); // arrow keys pick a part, not move the song
    $('gViewSeg').onclick = (e) => { const b = e.target.closest('button'); if (b && S.gtr) { setGuitar({ view: b.dataset.v }); b.blur(); } };
    $('pedalBtn').onclick = () => {
      S.opts.pedal = !S.opts.pedal;
      saveOpts();
      $('pedalBtn').blur();
      $('pedalBtn').classList.toggle('on', S.opts.pedal);
      $('pedalBtn').setAttribute('aria-pressed', String(S.opts.pedal));
      const marked = S.song && S.song.pedal && S.song.pedal.length;
      showToast(S.opts.pedal
        ? 'Sustain pedal on: notes ring on after the key comes up, ' + (S.song ? (marked ? 'following the pedal marks in this song.' : 'lifting at each change of chord and each bar (this song has no pedal marks).') : 'following the song\'s pedal marks, or lifting at each chord change.')
        : 'Sustain pedal off.', 5000);
    };
    // Difficulty menu: the level, and how loud the ghost notes play (off unless turned up)
    const levelPop = $('levelPop');
    const closeLevel = () => { levelPop.hidden = true; $('levelBtn').setAttribute('aria-expanded', 'false'); };
    $('levelBtn').onclick = (e) => {
      e.stopPropagation();
      levelPop.hidden = !levelPop.hidden;
      $('levelBtn').setAttribute('aria-expanded', String(!levelPop.hidden));
      $('levelBtn').blur();
    };
    document.addEventListener('pointerdown', (e) => { if (!levelPop.hidden && !$('levelWrap').contains(e.target)) closeLevel(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !levelPop.hidden) closeLevel(); });
    levelPop.onclick = (e) => {
      const b = e.target.closest('[data-level]');
      if (!b) return;
      S.opts.level = b.dataset.level;
      saveOpts();
      if (S.song && S.instrument === 'piano') {
        const n = P.Difficulty.mark(S.song, S.opts.level);
        rebuildSteps();
        seekTo(S.time);
        showToast(S.opts.level === 'full' ? 'Full song: every note is yours to play.'
          : ({ hard: 'Hard', medium: 'Medium', easy: 'Easy' }[S.opts.level]) + ': ' + n + ' notes are ghosts now (the faint outlines). You don’t have to play them' + (S.opts.ghostVol ? ', and Karambit plays them for you.' : '. Turn up Ghost notes in this menu to hear them.'), 5000);
      }
      applyInstrumentUI();
      closeLevel();
    };
    // Save the Easy / Medium version as a song of its own (no ghost notes), and open it in the note editor to check
    $('levelSave').onclick = async () => {
      closeLevel();
      if (!S.song || !S.opts.level || S.opts.level === 'full') return;
      const name = { hard: 'Hard', medium: 'Medium', easy: 'Easy' }[S.opts.level];
      const title = (S.song.title || 'Song').replace(/\s*\((Easy|Medium|Hard)\)$/, '') + ' (' + name + ')';
      try {
        const bytes = P.NoteEditor.songMidi(S.song, title, (n) => !n.ghost);
        const { entry } = await P.Library.add(new File([bytes], title.replace(/[\\/:*?"<>|]/g, ' ') + '.mid'), { buf: bytes.buffer, title, custom: true });
        await P.Library.rename(entry.id, title);
        const { song } = await P.Library.open(entry.id);
        await loadSong(song, title, 'lib:' + entry.id, 'piano');
        await P.NoteEditor.open({ fromSong: true });
        showToast('Saved "' + esc(title) + '" to your songs, without the ghost notes. Check it over here in the editor: add back anything that sounds too bare. Then make its video like any other song.', 9000);
      } catch (err) {
        console.error(err);
        showToast('Couldn’t save the ' + name + ' version: ' + esc(err.message || String(err)));
      }
    };
    $('ghostVol').oninput = () => {
      S.opts.ghostVol = Number($('ghostVol').value);
      saveOpts();
      applyInstrumentUI();
    };
    $('ghostVol').addEventListener('keydown', (e) => e.stopPropagation()); // (arrow keys change the volume, not the song)
    $('gBothBtn').onclick = () => {
      S.opts.gHearBoth = !S.opts.gHearBoth;
      saveOpts();
      $('gBothBtn').blur();
      $('gBothBtn').classList.toggle('on', S.opts.gHearBoth);
      $('gBothBtn').setAttribute('aria-pressed', String(S.opts.gHearBoth));
      showToast(S.opts.gHearBoth
        ? "Hear both: Karambit plays the other hand's part (the faint notes) while you play yours." + (P.Input.mic.on ? ' Use headphones (or a cable) so the microphone only hears your guitar.' : '')
        : 'Only your part plays now.', 5000);
    };
    $('gHandSeg').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b || !S.gtr) return;
      b.blur();
      if (S.opts.gHand === b.dataset.v) return;
      S.opts.gHand = b.dataset.v;
      setGuitar({}); // (the song again, with the other hand's part)
      if (P.ScorePage.open) P.ScorePage.songChanged();
    };

    // Settings panel
    const bind = (id, key, after) => {
      const el = $(id);
      if (el.type === 'checkbox') el.checked = !!S.opts[key];
      else el.value = S.opts[key];
      el.oninput = () => {
        S.opts[key] = el.type === 'checkbox' ? el.checked : Number(el.value);
        saveOpts();
        after && after();
      };
    };
    bind('optNames', 'names');
    bind('optOther', 'other');
    bind('optMySound', 'mySound');
    bind('optOctave', 'octave');
    bind('optChords', 'chords');
    bind('optNumerals', 'numerals');
    bind('optGlow', 'glow');
    bind('optLyrics', 'lyrics');
    $('fitBtn').onclick = () => { S.opts.fit = !S.opts.fit; saveOpts(); computeRange(); $('fitBtn').blur(); };
    $('keyBtn').onclick = () => { toggleKeyPanel(); $('keyBtn').blur(); };
    bind('optSheet', 'sheet', loadSheet);
    bind('optSens', 'sens');
    bind('optLeeway', 'leeway');
    wireSound();
    wireVolume();
    wireSheetBar();
    $('midiBtn').onclick = () => P.Input.enableMidi();
    $('settingsBtn').onclick =() => ($('settings').hidden = !$('settings').hidden);
    $('settingsClose').onclick = () => ($('settings').hidden = true);
    // Clicking anywhere outside Settings (or the song info box) closes it. Boxes that pop up over
    // everything (the library, confirmations, the toasts) don't count.
    document.addEventListener('pointerdown', (e) => {
      const t = e.target;
      if (!(t instanceof Element) || t.closest('.modal, .modal-box, .toast, #toast')) return;
      if (!$('settings').hidden && !t.closest('#settings, #settingsBtn')) $('settings').hidden = true;
      if (!$('infoPanel').hidden && !t.closest('#infoPanel, #songInfo')) $('infoPanel').hidden = true;
      if (!$('keyPanel').hidden && !t.closest('#keyPanel, #keyBtn')) $('keyPanel').hidden = true;
    }, true);

    // Keyboard shortcuts (letters are taken by the computer-key piano)
    window.addEventListener('keydown', (e) => {
      if ((e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') || e.target.tagName === 'SELECT') return;
      if (!$('videoStudio').hidden) return; // the video page has its own keys (video-studio.js)
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.code === 'KeyR' || e.code === 'Home') { e.preventDefault(); restart(); updateButtons(); }
      else if (e.code === 'ArrowLeft' && S.song) { e.preventDefault(); seekTo(S.time - 2 * S.tempo); }
      else if (e.code === 'ArrowRight' && S.song) { e.preventDefault(); seekTo(S.time + 2 * S.tempo); }
      else if (e.code === 'KeyM') { e.preventDefault(); addMarker(); }
      else if (e.code === 'KeyB') { e.preventDefault(); backToMarker(); }
      else if (e.code === 'Escape') { $('settings').hidden = true; $('infoPanel').hidden = true; $('keyPanel').hidden = true; }
    });

    // Drag and drop
    let dragDepth = 0;
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const editing = () => P.NoteEditor && P.NoteEditor.isOpen; // (the note editor takes recordings dropped on it)
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('drop').textContent = editing() ? 'Drop a recording of the song' : 'Drop your song file'; $('drop').hidden = false; });
    window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      $('drop').hidden = true;
      const files = [...e.dataTransfer.files];
      if (files.length && editing()) P.NoteEditor.dropFiles(files);
      else if (files.length) importFiles(files);
    });
  }

  // ------------------------------------------------------------ sound
  // (while a song plays, its notes are left ringing: the preview chord just joins in)
  function previewSound() {
    if (!S.playing) P.Synth.stopAll();
    [60, 64, 67, 72].forEach((m, i) => setTimeout(() => P.Synth.play(m, i === 3 ? 1.2 : 0.35, 85), i * 180));
  }
  function soundNote() {
    const n = $('soundNote');
    n.textContent = S.opts.sound === 'grand' && P.Synth.samplesState === 'ready'
      ? 'Grand piano recordings: Salamander Grand Piano by Alexander Holm (CC BY 3.0).'
      : '';
  }
  // The sound list shows the current instrument's sounds
  function fillSounds() {
    const sel = $('optSound');
    sel.innerHTML = '';
    for (const [k, name] of Object.entries(P.Synth.voices)) if (P.Synth.isGuitarVoice(k) === (S.instrument === 'guitar')) sel.add(new Option(name, k));
    sel.value = S.instrument === 'guitar' ? S.opts.gSound : S.opts.sound;
  }
  async function chooseSound(key, preview) {
    const sel = $('optSound');
    if (P.Synth.isGuitarVoice(key)) {
      await P.Synth.setVoice(key);
      S.opts.gSound = key;
      saveOpts();
      sel.value = key;
      $('soundNote').textContent = S.baseSong && S.baseSong.gp && S.opts.bandOn
        ? "The band is on for this song, so in Listen it plays your part with the file's own guitar sound. This sound is for everything else."
        : '';
      if (preview && !S.playing) previewSound(); // (while a song plays, its next notes are the preview)
      return;
    }
    if (key === 'grand' && P.Synth.samplesState !== 'ready') {
      $('soundNote').textContent = 'Loading the piano recordings…';
      const ok = await P.Synth.setVoice('grand', (f) => { $('soundNote').textContent = 'Loading the piano recordings… ' + Math.round(f * 100) + '%'; });
      if (!ok) {
        showToast("The recorded grand piano isn't installed yet, so Karambit is using its own piano sound.", 6000);
        await P.Synth.setVoice('piano');
        S.opts.sound = 'piano';
        saveOpts();
        sel.value = 'piano';
        soundNote();
        return;
      }
    } else {
      await P.Synth.setVoice(key);
    }
    S.opts.sound = key;
    saveOpts();
    sel.value = key;
    soundNote();
    if (preview && !S.playing) previewSound();
  }
  function wireSound() {
    const sel = $('optSound');
    fillSounds();
    sel.onchange = () => { if (!P.Synth.isGuitarVoice(sel.value)) localStorage.setItem('keyfall.soundChosen', '1'); chooseSound(sel.value, true); };
    $('soundTry').onclick = previewSound;
    // The recordings need the audio system, which only starts after a click
    chooseSound(S.instrument === 'guitar' ? S.opts.gSound : S.opts.sound, false); // the recordings can be loaded before the first click; they just can't be heard until then
  }

  // ------------------------------------------------------------ start
  P.Input.init({
    noteOn: onNoteOn,
    noteOff: onNoteOff,
    pedal: midiPedalChange,
    midiStatus(names, err) {
      $('midiStatus').textContent = names ? 'MIDI: ' + names : '';
      $('midiStatus').title = err || '';
      // A MIDI keyboard that has just been connected is heard directly, so the piano's mic goes off (it would hear
      // the speakers too). Turning the mic back on afterwards is up to you: it stays on until another one connects.
      const now = names ? names.split(', ') : [];
      const fresh = now.filter((n) => !midiSeen.has(n));
      midiSeen = new Set(now);
      S.midiNames = now;
      if (P.InputMenu && P.InputMenu.open) P.InputMenu.refresh();
      if (fresh.length && S.instrument === 'piano') {
        const micWasOn = P.Input.mic.on;
        if (micWasOn) stopMic();
        const parts = ['MIDI keyboard found: ' + esc(fresh.join(', ')) + '.'];
        if (micWasOn) parts.push('The mic is off now, since the keyboard is heard directly. Press Mic to turn it back on.');
        if (!S.opts.midiSound) parts.push('To hear it in your headphones, open the arrow next to Mic.');
        if (parts.length > 1) showToast(parts.join(' '), 7000);
      }
    },
    octave(base) { showToast('Computer keys now start at ' + P.noteName(base), 1500); },
  });
  P.Renderer.init($('stage'));
  P.TabStrip.attach($('tabStrip'));
  wire();
  wireStripDrag();
  applyInstrumentUI();
  computeRange();
  updateButtons();
  $('sheetWrap').classList.toggle('hidden', !S.opts.sheet);
  requestAnimationFrame(frame);
  // The microphone is checked on its own fast timer so listening never depends on the screen's frame rate.
  let lastOnset = -1;
  setInterval(() => {
    if (!P.Input.mic.on) return;
    if (P.Input.mic.onsetAt !== lastOnset) { lastOnset = P.Input.mic.onsetAt; if (lastOnset > 0 && S.playing) noteStrum(); }
    P.Input.mic.leeway = S.opts.leeway || 40;
    P.Input.mic.threshold = 28 - S.opts.sens * 2; // sensitivity 1..10 -> 26..8 dB above the room's noise (18 by default)
    const practice = P.Theory && P.Theory.micTargets(); // the theory page's note-reading practice
    if (practice) P.Input.pollMic(practice, performance.now() / 1000, { lo: 36, hi: 96 });
    else P.Input.pollMic(micTargets(), performance.now() / 1000, S.range);
  }, 25);
  showLibrary(true);
  P.app = { setMidiSound, shownSong, renderLibrary, showLibrary, loadSong, importFiles, seekTo, restart, onNoteOn, onNoteOff, togglePlay, showToast, setSheetMin, sizeSheet, state: S, saveOpts,
    chordNeed, setGuitar, setInstrument, partList, startMic, stopMic, applyMonitor, esc, setPart, startCalibration, pedalDur, setTranspose, refreshParts };
  if (P.LyricsEditor) P.LyricsEditor.wire();
  else window.addEventListener('DOMContentLoaded', () => P.LyricsEditor && P.LyricsEditor.wire());
  window.addEventListener('DOMContentLoaded', () => P.Theory && P.Theory.wire());
})();
