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
    mode: 'wait', hands: 'both', tempo: 1,
    range: { lo: 48, hi: 84 },
    held: new Map(),   // midi -> 'good' | 'bad' | 'heard'  (keys held right now)
    keyFx: new Map(),  // midi -> {kind, until}  (short flashes, e.g. from the mic)
    audioCursor: 0,
    loop: { a: null, b: null },
    stats: { hits: 0, wrong: 0, missed: 0 },
    markers: [],       // saved spots to jump back to (song seconds)
    chords: [],        // chord changes in the song, for the labels next to falling notes
    opts: { names: true, chords: true, other: false, mySound: true, octave: false, fit: false, sheet: true, sens: 5, sound: 'grand', lyrics: true, volume: 100, muted: false, sheetScale: 1, sheetMin: false, libSort: 'added', numerals: true, glow: true },
    isActive: (n) => S.hands === 'both' || n.hand === S.hands,
    get currentStep() { return S.steps[S.stepIdx] || null; },
  };
  P.state = S; // handy for debugging in the console

  // ------------------------------------------------------------ settings persistence
  try { Object.assign(S.opts, JSON.parse(localStorage.getItem('keyfall.opts') || '{}')); } catch (e) {}
  S.opts.fit = false; // every song starts with the full keyboard
  if (!localStorage.getItem('keyfall.soundChosen')) S.opts.sound = 'grand'; // the recorded grand is the default until someone picks a sound
  const saveOpts = () => localStorage.setItem('keyfall.opts', JSON.stringify(S.opts));

  // ------------------------------------------------------------ song setup
  async function loadSong(song, title, key) {
    if (!song.notes.length) throw new Error('This file has no notes to play.');
    song.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    song.title = title || song.title || 'Untitled';
    song.duration = Math.max(...song.notes.map((n) => n.start + n.dur));
    song.maxDur = Math.max(...song.notes.map((n) => n.dur));
    S.song = song;
    S.songKey = key || 'song:' + song.title + ':' + song.notes.length;
    S.musicKey = P.songKey(song); // the key the music is in (C major...), for the chord numbers
    S.loop = { a: null, b: null };
    S.markers = loadMarkers();
    renderMarkers();
    computeRange();
    rebuildSteps();
    buildChords();
    restart();
    S.playing = false;
    $('songTitle').textContent = song.title;
    renderInfo();
    $('infoPanel').hidden = true;
    showLibrary(false);
    updateButtons();
    await loadSheet();
  }

  // The sheet strip's size: drawn at sheetScale (dragging the bar under it), or tucked away (sheetMin)
  const SCALE_MIN = 0.35, SCALE_MAX = 1.6;
  function sizeSheet() {
    const wrap = $('sheetWrap'), bar = $('sheetBar');
    const on = !!(S.opts.sheet && S.song);
    bar.hidden = !on;
    wrap.classList.toggle('min', on && !!S.opts.sheetMin);
    bar.classList.toggle('min', !!S.opts.sheetMin);
    $('sheetMinBtn').textContent = S.opts.sheetMin ? 'Show sheet music ▾' : 'Hide sheet ▴';
    $('sheetMinBtn').title = S.opts.sheetMin ? 'Bring the sheet music back' : 'Hide the sheet music (it stays ready to bring back)';
    const s = Math.max(SCALE_MIN, Math.min(SCALE_MAX, S.opts.sheetScale || 1));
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
      const nat = P.Sheet.naturalHeight;
      if (!nat) return;
      drag = { y: e.clientY, h: nat * P.Sheet.scale, nat };
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
      e.preventDefault();
    });
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const maxH = Math.max(80, window.innerHeight * 0.75);
      const h = Math.max(40, Math.min(maxH, drag.h + e.clientY - drag.y));
      S.opts.sheetScale = Math.max(SCALE_MIN, Math.min(SCALE_MAX, h / drag.nat));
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
      S.opts.sheetScale = 1;
      saveOpts();
      sizeSheet();
    });
    $('sheetMinBtn').onclick = () => { setSheetMin(!S.opts.sheetMin); $('sheetMinBtn').blur(); };
  }

  async function loadSheet() {
    const wrap = $('sheetWrap');
    wrap.classList.toggle('hidden', !S.opts.sheet);
    sizeSheet();
    $('sheetMsg').textContent = '';
    if (!S.song || !S.opts.sheet) return;
    if (!S.song.xml) {
      $('sheet').innerHTML = '';
      $('sheetMsg').textContent = "Sheet music couldn't be written for this MIDI file.";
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
    if (!S.opts.fit || !S.song) { S.range = { lo: 21, hi: 108 }; return; }
    let lo = Math.max(21, Math.min(...S.song.notes.map((n) => n.midi)) - 3);
    let hi = Math.min(108, Math.max(...S.song.notes.map((n) => n.midi)) + 3);
    if (P.isBlack(lo)) lo--; // keyboard edges must be white keys
    if (P.isBlack(hi)) hi++;
    S.range = { lo, hi };
  }

  // All notes sounding at time t (just started or still held), named as a chord if they form one.
  // hand: only that hand's notes ('L' or 'R'), or both when left out.
  function chordAt(t, hand) {
    const notes = S.song.notes.filter((n) => (!hand || n.hand === hand) && n.start <= t + 0.04 && n.start + n.dur > t + 0.05);
    // Unspelled (MIDI) notes are named to suit the key: flats in flat keys, and for chords borrowed from a flat side (♭VI, ♭VII...)
    const key = S.musicKey;
    let chord = P.chordName(notes, key && key.fifths < 0);
    if (chord && key && key.fifths >= 0 && /^♭/.test(P.romanFor(chord, key))) chord = P.chordName(notes, true);
    return chord ? { chord, midis: [...new Set(notes.map((n) => n.midi))], hands: new Set(notes.map((n) => n.hand)), time: t } : null;
  }

  // Every point where the harmony changes, for the chord labels beside the falling notes.
  // The harmony of both hands together goes on the left (beside the left hand); a chord the right hand
  // plays by itself also gets its own label on the right of its keys.
  function buildChords() {
    S.chords = [];
    const notes = S.song.notes;
    const twoHands = notes.some((n) => n.hand === 'L') && notes.some((n) => n.hand === 'R');
    const changes = (hand, keep, side) => {
      let lastSym = null, lastT = -1;
      for (const n of notes) {
        if (hand && n.hand !== hand) continue;
        if (n.start - lastT < 0.04) continue;
        lastT = n.start;
        const c = chordAt(n.start, hand);
        const sym = c ? c.chord.symbol : null;
        if (c && sym !== lastSym && keep(c)) S.chords.push({ ...c, side, numeral: P.romanFor(c.chord, S.musicKey) });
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

  function seekTo(t, keepSound) {
    S.time = t;
    if (!keepSound) P.Synth.stopAll();
    const notes = S.song.notes;
    let i = 0;
    while (i < notes.length && notes[i].start < t) i++;
    S.audioCursor = i;
    for (const n of notes) { n.hit = n.start < t - 1e-6; n.state = null; }
    S.stepIdx = 0;
    while (S.stepIdx < S.steps.length && S.steps[S.stepIdx].time < t - 1e-6) S.stepIdx++;
    S.waiting = false;
    S.finished = false;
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
      for (const n of step.notes) if (n.midi === target.midi) n.hit = true;
      S.stats.hits++;
      if (step.notes.every((n) => n.hit)) { S.stepIdx++; S.waiting = false; }
      return true;
    }
    // play-along: closest not-yet-played matching note within the window
    const win = FLOW_WIN * S.tempo;
    let best = null;
    for (let i = S.stepIdx; i < S.steps.length && S.steps[i].time <= S.time + win; i++) {
      for (const n of S.steps[i].notes) {
        if (n.hit || !sameNote(midi, n.midi) || Math.abs(n.start - S.time) > win) continue;
        if (!best || Math.abs(n.start - S.time) < Math.abs(best.start - S.time)) best = n;
      }
    }
    if (!best) return false;
    best.hit = true;
    best.state = 'hit';
    S.stats.hits++;
    return true;
  }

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
  function onNoteOn(midi, vel, source) {
    if (source === 'keys' && S.opts.mySound) P.Synth.noteOn(midi, vel);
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
    if (!good) S.stats.wrong++;
    if (good) octaveMisses = [];
    else if (source === 'mic' || source === 'mic-any') noteOctaveMiss(midi);
    showKey(midi, good ? 'good' : 'bad', source);
  }

  function onNoteOff(midi, source) {
    if (source === 'keys') P.Synth.noteOff(midi);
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
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (S.song && S.playing) advance(dt);
    if (P.Input.mic.on) $('micMeter').firstElementChild.style.width = Math.min(100, P.Input.mic.level * 400) + '%';
    P.Renderer.draw(S, now);
    if (S.opts.sheet && S.song) {
      const wrap = $('sheetWrap');
      P.Sheet.update(Math.max(S.time, firstNoteTime()), wrap.clientWidth * 0.3, sheetLine);
    }
    updateHud();
    checkBpm();
    requestAnimationFrame(frame);
  }

  function advance(dt) {
    let next = S.time + dt * S.tempo;
    if (S.mode === 'wait') {
      const step = S.currentStep;
      S.waiting = !!step && next >= step.time;
      if (S.waiting) next = step.time;
    }
    // Sound the notes we pass (everything in Listen mode, the other hand if asked)
    const notes = S.song.notes;
    while (S.audioCursor < notes.length && notes[S.audioCursor].start < next) {
      const n = notes[S.audioCursor++];
      if (S.mode === 'listen' || (!S.isActive(n) && S.opts.other)) P.Synth.play(n.midi, n.dur / S.tempo, n.vel);
      if (S.mode === 'listen') n.hit = true;
    }
    S.time = next;

    if (S.mode === 'flow') {
      const win = FLOW_WIN * S.tempo;
      while (S.stepIdx < S.steps.length && S.steps[S.stepIdx].time < S.time - win) {
        for (const n of S.steps[S.stepIdx].notes) if (!n.hit) { n.state = 'missed'; S.stats.missed++; }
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
      const left = S.currentStep.notes.filter((n) => !n.hit).map((n) => n.name || P.noteName(n.midi));
      status = `Play <b>${[...new Set(left)].join(' + ')}</b>`;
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
    for (const [id, v] of [['modeSeg', S.mode], ['handsSeg', S.hands]]) {
      for (const btn of $(id).children) {
        btn.classList.toggle('on', btn.dataset.v === v);
        btn.setAttribute('aria-checked', btn.dataset.v === v);
      }
    }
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
    $('libClose').hidden = !S.song;
    if (show) {
      if (S.playing) togglePlay();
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
    const az = S.opts.libSort === 'az';
    document.querySelectorAll('#libSort button').forEach((b) => b.classList.toggle('on', b.dataset.v === (az ? 'az' : 'added')));
    libSongsCache = songs;
    document.querySelector('.lib-cols').classList.toggle('no-songs', !songs.length);
    const query = $('libSearch').value.trim();
    let inFolder = false; // while searching, songs from folders are listed too, with their folder named
    const row = (s) => `
        <div class="lib-row" data-id="${s.id}" draggable="true">
          <span class="badge ${s.kind === 'midi' ? 'midi' : ''}">${s.kind === 'midi' ? 'MIDI' : 'Sheet music'}</span>
          <span class="name" title="${esc(s.fileName)}">${esc(s.title)}</span>
          ${inFolder && s.folder ? `<span class="meta">in ${esc(s.folder)}</span>` : ''}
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
    } else if (!songs.length) {
      list.innerHTML = '<div class="lib-empty">Your imported songs will show up here. Click <b>Import songs</b> or drag a MusicXML or MIDI file onto this window.</div>';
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
    $('libDemos').innerHTML = Object.entries(P.demos).map(([key, d]) => `
      <div class="lib-row" data-demo="${key}">
        <span class="badge">Sheet music</span>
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
  const storedFolders = () => readJSON('keyfall.folders', []);
  const saveFolders = (list) => localStorage.setItem('keyfall.folders', JSON.stringify([...new Set(list)]));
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
      (song.folder ? `<div class="mm-sep"></div><button data-out><span>Take out of "${esc(song.folder)}"</span></button>` : '');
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
        const d = P.demos[row.dataset.demo];
        await loadSong(d.load(), d.title, 'demo:' + row.dataset.demo);
      } else if (row.dataset.id) {
        const { entry, song } = await P.Library.open(row.dataset.id);
        await loadSong(song, entry.title, 'lib:' + entry.id);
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
      await loadSong(added[0].song, added[0].entry.title, 'lib:' + added[0].entry.id);
      return;
    }
    const lines = [];
    if (added.length) lines.push(`Added ${added.length} song${added.length > 1 ? 's' : ''} to your library.`);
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
    const bpm = bpmNow();
    if (bpm) bits.push((i.tempoText ? i.tempoText + ' ' : '') + '♩ = ' + Math.round(bpm * S.tempo) + (S.tempo !== 1 ? ` (${Math.round(bpm)} at full speed)` : ''));
    if (i.key) bits.push(i.key.replace(/ \(.*\)$/, ''));
    else if (S.musicKey) bits.push(S.musicKey.name + ' (guessed)');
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
    const rh = song.notes.filter((n) => n.hand === 'R').length;
    add('Notes', `${song.notes.length} (right hand ${rh}, left hand ${song.notes.length - rh})`);
    const lo = Math.min(...song.notes.map((n) => n.midi)), hi = Math.max(...song.notes.map((n) => n.midi));
    add('Lowest / highest', P.noteName(lo) + ' to ' + P.noteName(hi));
    if (i.parts && i.parts.length) add('Instruments', i.parts.join(', '));
    add('Copyright', i.rights);
    add('File type', song.autoSheet ? 'MIDI (sheet music written from its notes)' : song.xml ? 'Sheet music (MusicXML)' : 'MIDI');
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
  let calib = null;
  async function startCalibration() {
    if (!P.Input.mic.on) await $('micBtn').onclick();
    if (!P.Input.mic.on) return;
    if (S.playing) togglePlay();
    calib = { strikes: [], heard: [], checking: false };
    $('calibText').innerHTML = 'Play <b>middle C</b> (the key with the red dot) <b>3 times</b>, about a second apart.';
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
      const ok = notes.some((n) => n.m === 60);
      $('calibHeard').innerHTML = ok
        ? `Heard <b>C4</b>, middle C. ✓ All set.`
        : `Heard ${names.length ? '<b>' + names.join(' + ') + '</b>' : 'nothing clear'}. Try once more, or press Done.`;
      return;
    }
    // A middle C has its 2nd harmonic (C5) clearly there; anything else was probably a bump or another key.
    const [a1, a2, a3] = probe;
    const ref = Math.max(a2, a3);
    if (!ref) { $('calibHeard').textContent = "That didn't sound like middle C. Try again."; return; }
    calib.strikes.push(20 * Math.log10((a1 + 1e-12) / ref));
    calib.heard.push(names.join(' + ') || '?');
    const dots = $('calibDots').querySelectorAll('span');
    dots.forEach((d, i) => d.classList.toggle('done', i < calib.strikes.length));
    $('calibHeard').textContent = 'Heard ' + calib.heard.join(', ');
    if (calib.strikes.length < 3) return;
    // How far below its overtones the fundamental came through (median of the 3 strikes).
    const r = calib.strikes.slice().sort((x, y) => x - y)[1];
    // Treat the speaker+mic like a filter losing ~12 dB per octave below some pitch, and find that pitch.
    const weakBelow = r > -6 ? 0 : Math.min(900, Math.round(262 * Math.pow(2, (-r - 3) / 12)));
    P.Input.mic.weakBelow = weakBelow;
    localStorage.setItem('keyfall.weakBelow', String(weakBelow));
    updateCalibNote();
    calib.checking = true;
    $('calibDots').hidden = true;
    $('calibText').innerHTML = (weakBelow
      ? `Your speaker or microphone barely carries the deepest part of low notes (below about ${weakBelow} Hz, around ${P.noteName(Math.round(69 + 12 * Math.log2(weakBelow / 440)))}), so Karambit will now recognise them by their overtones.`
      : 'Your setup carries middle C fully, so no changes are needed.') +
      ' Play middle C once more to check.';
    $('calibHeard').textContent = 'Listening…';
    $('calibDone').hidden = false;
  }

  function endCalibration() {
    calib = null;
    P.Input.mic.calib = null;
    $('calib').hidden = true;
  }

  function updateCalibNote() {
    const w = P.Input.mic.weakBelow;
    $('calibNote').innerHTML = w
      ? `Calibrated: low notes are recognised by their overtones below ${w} Hz. <a href="#" id="calibReset">Undo</a>`
      : 'If the wrong octave lights up when you play, calibrate with middle C.';
    const reset = $('calibReset');
    if (reset) reset.onclick = (e) => {
      e.preventDefault();
      P.Input.mic.weakBelow = 0;
      localStorage.removeItem('keyfall.weakBelow');
      updateCalibNote();
    };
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
    $('libraryBtn').onclick = () => showLibrary($('library').classList.contains('hidden'));
    $('libClose').onclick = () => showLibrary(false);
    wireFolders();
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
    $('handsSeg').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      S.hands = b.dataset.v;
      if (S.song) { rebuildSteps(); seekTo(S.time); }
      updateButtons();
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

    $('micBtn').onclick = async () => {
      const b = $('micBtn');
      if (P.Input.mic.on) {
        P.Input.disableMic();
        $('micLbl').textContent = 'Mic off';
        b.classList.remove('on');
        $('micMeter').firstElementChild.style.width = '0';
        return;
      }
      try {
        await P.Input.enableMic();
        $('micLbl').textContent = 'Listening';
        b.classList.add('on');
        if (S.opts.other) showToast('Tip: with "Play the other hand for me" on, use headphones so the microphone only hears your piano.', 6000);
      } catch (err) {
        showToast("The microphone couldn't start: " + err.message + '. Check that this browser is allowed to use it.', 8000);
      }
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
    bind('optSheet', 'sheet', loadSheet);
    bind('optSens', 'sens');
    wireSound();
    wireVolume();
    wireSheetBar();
    $('midiBtn').onclick = () => P.Input.enableMidi();
    $('settingsBtn').onclick =() => ($('settings').hidden = !$('settings').hidden);
    $('settingsClose').onclick = () => ($('settings').hidden = true);

    // Keyboard shortcuts (letters are taken by the computer-key piano)
    window.addEventListener('keydown', (e) => {
      if ((e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') || e.target.tagName === 'SELECT') return;
      if (!$('videoDlg').hidden) { // the export dialog is open: no shortcuts, Esc closes it (unless it's working)
        if (e.code === 'Escape' && $('vxWork').hidden) $('videoDlg').hidden = true;
        return;
      }
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.code === 'KeyR' || e.code === 'Home') { e.preventDefault(); restart(); updateButtons(); }
      else if (e.code === 'ArrowLeft' && S.song) { e.preventDefault(); seekTo(S.time - 2 * S.tempo); }
      else if (e.code === 'ArrowRight' && S.song) { e.preventDefault(); seekTo(S.time + 2 * S.tempo); }
      else if (e.code === 'KeyM') { e.preventDefault(); addMarker(); }
      else if (e.code === 'KeyB') { e.preventDefault(); backToMarker(); }
      else if (e.code === 'Escape') { $('settings').hidden = true; $('infoPanel').hidden = true; }
    });

    // Drag and drop
    let dragDepth = 0;
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('drop').hidden = false; });
    window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      $('drop').hidden = true;
      const files = [...e.dataTransfer.files];
      if (files.length) importFiles(files);
    });
  }

  // ------------------------------------------------------------ sound
  function previewSound() {
    P.Synth.stopAll();
    [60, 64, 67, 72].forEach((m, i) => setTimeout(() => P.Synth.play(m, i === 3 ? 1.2 : 0.35, 85), i * 180));
  }
  function soundNote() {
    const n = $('soundNote');
    n.textContent = S.opts.sound === 'grand' && P.Synth.samplesState === 'ready'
      ? 'Grand piano recordings: Salamander Grand Piano by Alexander Holm (CC BY 3.0).'
      : '';
  }
  async function chooseSound(key, preview) {
    const sel = $('optSound');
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
    if (preview) previewSound();
  }
  function wireSound() {
    const sel = $('optSound');
    for (const [k, name] of Object.entries(P.Synth.voices)) sel.add(new Option(name, k));
    sel.value = S.opts.sound;
    sel.onchange = () => { localStorage.setItem('keyfall.soundChosen', '1'); chooseSound(sel.value, true); };
    $('soundTry').onclick = previewSound;
    // The recordings need the audio system, which only starts after a click
    chooseSound(S.opts.sound, false); // the recordings can be loaded before the first click; they just can't be heard until then
  }

  // ------------------------------------------------------------ start
  P.Input.init({
    noteOn: onNoteOn,
    noteOff: onNoteOff,
    midiStatus(names, err) {
      $('midiStatus').textContent = names ? 'MIDI: ' + names : '';
      $('midiStatus').title = err || '';
    },
    octave(base) { showToast('Computer keys now start at ' + P.noteName(base), 1500); },
  });
  P.Renderer.init($('stage'));
  wire();
  computeRange();
  updateButtons();
  $('sheetWrap').classList.toggle('hidden', !S.opts.sheet);
  requestAnimationFrame(frame);
  // The microphone is checked on its own fast timer so listening never depends on the screen's frame rate.
  setInterval(() => {
    if (!P.Input.mic.on) return;
    P.Input.mic.threshold = 28 - S.opts.sens * 2; // sensitivity 1..10 -> 26..8 dB above the room's noise (18 by default)
    const practice = P.Theory && P.Theory.micTargets(); // the theory page's note-reading practice
    if (practice) P.Input.pollMic(practice, performance.now() / 1000, { lo: 36, hi: 96 });
    else P.Input.pollMic(micTargets(), performance.now() / 1000, S.range);
  }, 25);
  showLibrary(true);
  P.app = { loadSong, importFiles, seekTo, restart, onNoteOn, onNoteOff, togglePlay, showToast, setSheetMin, sizeSheet, state: S, saveOpts };
  if (P.LyricsEditor) P.LyricsEditor.wire();
  else window.addEventListener('DOMContentLoaded', () => P.LyricsEditor && P.LyricsEditor.wire());
  window.addEventListener('DOMContentLoaded', () => P.Theory && P.Theory.wire());
})();
