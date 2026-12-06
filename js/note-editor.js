// The note editor: a piano roll (time across, the keyboard down the side) for fixing a song's notes or writing
// one from nothing, with a recording of the song alongside to check it against by ear (its waveform under the
// bar numbers, played in time with the notes). Saved songs are written as MIDI files with a track per part,
// so Karambit reads them back like any MIDI file: sheet music, falling notes and exports all follow the edits.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const S = () => P.app.state;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const LO = 21, HI = 108; // the piano's keys
  const KEYW = 58, RULER = 24, WAVE_H = 64;
  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const nameOf = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);
  const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);

  // ---------------------------------------------------------------- the model
  // M: { title, tpq, notes: [{midi, on, off, hand, vel}] (ticks), tempos: [{tick, uspq}], timeSigs: [{tick, num, den}],
  //      keySigs: [{tick, fifths, minor}], parts: [{id, name, program}], lyrics: [{tick, text, joinNext, brk}], pedal: [{tick, down}] }
  let M = null;
  let source = null; // { libId, kind (the library entry's: 'midi' | ...), key (the song key in the app), fresh (a new song) }
  let sel = new Set();
  let undoStack = [], redoStack = [];
  let dirty = false;
  const view = { ppq: 90, row: 15, scrollTick: 0, scrollY: 0 };
  let tool = 'select';
  let snapDiv = 4; // grid: a quarter note divided by this (4: sixteenths); 0 = off; 'T8'/'T16' triplets
  let drawPart = 'R';
  let playhead = 0;
  let clipboard = null;
  const muted = new Set();
  const hid = new Set(); // found parts hidden from view (the eye in Detected notes): not drawn, played or picked
  let metronome = false;

  const tpq = () => M.tpq;
  const snapTicks = () => (snapDiv === 0 ? 1 : snapDiv === 'T8' ? M.tpq / 3 : snapDiv === 'T16' ? M.tpq / 6 : M.tpq / snapDiv);
  const snap = (t) => (snapDiv === 0 ? Math.round(t) : Math.round(t / snapTicks()) * snapTicks());
  const snapFloor = (t) => (snapDiv === 0 ? Math.round(t) : Math.floor(t / snapTicks() + 1e-6) * snapTicks());
  // Editor settings (the button next to Back)
  const opt = (() => {
    const d = { follow: true, auto: true, len: 8 };
    try { return { ...d, ...JSON.parse(localStorage.getItem('karambit.neOpts') || '{}') }; } catch (e) { return d; }
  })();
  const saveOpt = () => localStorage.setItem('karambit.neOpts', JSON.stringify(opt));
  const newLen = () => (M.tpq * 4) / (opt.len || 8); // (new notes: an eighth note, unless the settings say otherwise)

  // tempo map: ticks <-> seconds
  function segs() {
    const ts = (M.tempos.length ? M.tempos : [{ tick: 0, uspq: 500000 }]).slice().sort((a, b) => a.tick - b.tick);
    if (ts[0].tick > 0) ts.unshift({ tick: 0, uspq: ts[0].uspq });
    const out = [];
    let sec = 0;
    ts.forEach((t, i) => {
      if (i) sec += ((t.tick - ts[i - 1].tick) * ts[i - 1].uspq) / M.tpq / 1e6;
      out.push({ tick: t.tick, sec, uspq: t.uspq });
    });
    return out;
  }
  let segCache = null;
  const sg = () => segCache || (segCache = segs());
  function tickToSec(t) {
    const s = sg();
    let k = s[0];
    for (const x of s) if (x.tick <= t) k = x; else break;
    return k.sec + ((t - k.tick) * k.uspq) / M.tpq / 1e6;
  }
  function secToTick(sec) {
    const s = sg();
    let k = s[0];
    for (const x of s) if (x.sec <= sec) k = x; else break;
    return k.tick + ((sec - k.sec) * 1e6 * M.tpq) / k.uspq;
  }
  // bars: [{tick, num, den, len}] up to tick `end`
  function barsTo(end) {
    const ts = (M.timeSigs.length ? M.timeSigs : [{ tick: 0, num: 4, den: 4 }]).slice().sort((a, b) => a.tick - b.tick);
    const out = [];
    let tick = 0, k = 0, sig = ts[0].tick <= 0 ? ts[0] : { num: 4, den: 4 };
    while (tick <= end && out.length < 20000) {
      while (k < ts.length && ts[k].tick <= tick) sig = ts[k++];
      const len = Math.max(1, Math.round((sig.num * M.tpq * 4) / sig.den));
      out.push({ tick, num: sig.num, den: sig.den, len });
      tick += len;
    }
    return out;
  }
  const songEnd = () => M.notes.reduce((m, n) => Math.max(m, n.off), 0);

  // The song as the editor works on it, from what Karambit read
  function fromSong(song, title) {
    const m = { title, tpq: 480, notes: [], tempos: [], timeSigs: [], keySigs: [], parts: [], lyrics: [], pedal: [] };
    const tk = song.ticks;
    if (tk) {
      m.tpq = tk.tpq;
      m.notes = tk.notes.map((n) => ({ midi: n.midi, on: n.on, off: Math.max(n.on + 1, n.off), hand: n.hand || 'R', vel: n.vel || 80 }));
      m.tempos = tk.tempos.map((t) => ({ tick: t.tick, uspq: t.uspq }));
      m.timeSigs = tk.timeSigs.map((t) => ({ tick: t.tick, num: t.num, den: t.den }));
      m.keySigs = tk.keySigs.map((k) => ({ tick: k.tick, fifths: k.fifths, minor: !!k.minor }));
      m.pedal = (tk.pedal || []).map((e) => ({ tick: e.tick, down: e.down }));
    } else {
      // (sheet music or a Guitar Pro file: its notes in seconds, put on a grid of 480 to the quarter note)
      const tm = song.tempoMap && song.tempoMap.length ? song.tempoMap : [{ t: 0, bpm: (song.info && song.info.bpm) || 120 }];
      let tick = 0;
      tm.forEach((x, i) => {
        if (i) tick += (x.t - tm[i - 1].t) * (tm[i - 1].bpm / 60) * m.tpq;
        m.tempos.push({ tick: Math.round(tick), uspq: Math.round(6e7 / x.bpm) });
      });
      M = m; segCache = null;
      const st = (s) => Math.max(0, Math.round(secToTick(s)));
      m.notes = song.notes.map((n) => ({ midi: n.midi, on: st(n.start), off: Math.max(st(n.start) + 1, st(n.start + n.dur)), hand: n.hand || 'R', vel: n.vel || 80 }));
      const den = +(((song.info && song.info.time) || '4/4').split('/')[1]) || 4;
      let last = null;
      for (const ms of song.measures || []) {
        const num = Math.max(1, Math.round((ms.lenQ * den) / 4));
        if (!last || last.num !== num) m.timeSigs.push((last = { tick: st(ms.start), num, den }));
      }
      if (!m.timeSigs.length) m.timeSigs.push({ tick: 0, num: 4, den });
      const i = song.info || {};
      if (i.keyFifths != null) m.keySigs.push({ tick: 0, fifths: i.keyFifths, minor: i.keyMode === 'minor' });
      for (const sp of song.pedal || []) { m.pedal.push({ tick: st(sp.a != null ? sp.a : sp.start), down: true }, { tick: st(sp.b != null ? sp.b : sp.end), down: false }); }
    }
    // (one of each per tick: files often repeat them in every track)
    const once = (list) => list.filter((x, i) => !list.slice(i + 1).some((y) => y.tick === x.tick));
    m.tempos = once(m.tempos); m.timeSigs = once(m.timeSigs); m.keySigs = once(m.keySigs);
    M = m; segCache = null;
    // the words as the song has them now (edited in Karambit or the file's)
    // (with each word's colour, and the staff it sits under when that's one hand's or one instrument's own)
    const items = (song.lyricItems || []).filter((l) => l.t != null);
    const handOf = (g) => {
      const hs = Object.keys(song.handStaves || {}).filter((h) => song.handStaves[h].includes(g));
      return hs.length === 1 ? hs[0] : null;
    };
    m.lyrics = items.length
      ? items.map((l) => ({ tick: Math.round(secToTick(l.t)), text: l.text, joinNext: !!l.joinNext, brk: !!l.brk, color: l.color || null, hand: l.g != null ? handOf(l.g) : null }))
      : (song.lyrics || []).filter((l) => l.t != null).map((l) => ({ tick: Math.round(secToTick(l.t)), text: l.text, joinNext: !!l.joinNext, brk: !!l.brk, color: l.color || null, hand: null }));
    m.parts = [{ id: 'R', name: 'Right hand', program: 0 }, { id: 'L', name: 'Left hand', program: 0 }]
      .concat((song.melodies || []).map((x) => ({ id: x.id, name: x.name, program: x.program || 0 })));
    // (any part a note names that isn't listed)
    for (const n of m.notes) if (!m.parts.some((p) => p.id === n.hand)) m.parts.push({ id: n.hand, name: 'Melody', program: 0 });
    // ("Found: ..." parts, from the Song to parts tool: ghost notes to draw over, like the editor's own Find notes)
    m.parts.forEach((p, i) => {
      if (!/^found\b/i.test(p.name)) return;
      const what = p.name.replace(/^found\s*:?\s*/i, '');
      const id = 'F' + ({ vocals: 'v', piano: 'p', bass: 'b', guitar: 'g', other: 'o' }[what.toLowerCase()] || 'x') + '-' + (i + 1);
      for (const n of m.notes) if (n.hand === p.id) n.hand = id;
      p.id = id;
      p.name = 'Found ' + what.toLowerCase();
    });
    m.notes.sort((a, b) => a.on - b.on || a.midi - b.midi);
    return m;
  }
  function blankModel(title) {
    return {
      title, tpq: 480, notes: [], tempos: [{ tick: 0, uspq: 600000 }], timeSigs: [{ tick: 0, num: 4, den: 4 }],
      keySigs: [{ tick: 0, fifths: 0, minor: false }], parts: [{ id: 'R', name: 'Right hand', program: 0 }, { id: 'L', name: 'Left hand', program: 0 }], lyrics: [], pedal: [],
    };
  }

  // ---------------------------------------------------------------- writing MIDI
  function vlq(n) { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; }
  const text = (s) => Array.from(new TextEncoder().encode(s));
  const meta = (type, bytes) => [0xff, type, ...vlq(bytes.length), ...bytes];
  function chunk(events) {
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const d = [];
    let last = 0;
    for (const e of events) { d.push(...vlq(Math.max(0, Math.round(e.tick) - last)), ...e.data); last = Math.max(last, Math.round(e.tick)); }
    d.push(0, 0xff, 0x2f, 0);
    return [0x4d, 0x54, 0x72, 0x6b, (d.length >>> 24) & 255, (d.length >> 16) & 255, (d.length >> 8) & 255, d.length & 255, ...d];
  }
  // Each part a track: the hands named so Karambit knows them, the other instruments with their own sound
  // (an instrument other than a piano, so they're read back as parts of their own)
  // (withFound: the found parts too, as "Found: ..." tracks, as Song to parts writes them: for a song with no notes of its own)
  function toMidi(m, withFound) {
    const head = [{ tick: 0, order: 0, data: meta(0x03, text(m.title || 'Song')) }];
    for (const t of m.tempos) head.push({ tick: t.tick, order: 1, data: meta(0x51, [(t.uspq >> 16) & 255, (t.uspq >> 8) & 255, t.uspq & 255]) });
    for (const t of m.timeSigs) head.push({ tick: t.tick, order: 2, data: meta(0x58, [t.num, Math.round(Math.log2(t.den)), 24, 8]) });
    for (const k of m.keySigs) head.push({ tick: k.tick, order: 3, data: meta(0x59, [k.fifths & 255, k.minor ? 1 : 0]) });
    // MIDI lyrics are plain text: the words' colours and staves go in one text event Karambit reads back
    const style = (m.lyrics || []).filter((l) => l.color || l.hand).map((l) => [l.tick, l.color || 0, l.hand || 0]);
    if (style.length) head.push({ tick: 0, order: 4, data: meta(0x01, text('karambit:lyrics ' + JSON.stringify(style))) });
    const chunks = [chunk(head)];
    const used = m.parts.filter((p) => (withFound || !isFound(p.id)) && m.notes.some((n) => n.hand === p.id)); // (found notes are suggestions: not in the file)
    const wordsOn = used.find((p) => P.isMelody(p.id)) || used[0];
    let nextCh = 1;
    for (const p of used) {
      const piano = p.id === 'R' || p.id === 'L';
      const ch = piano ? 0 : nextCh++ === 9 ? nextCh++ : nextCh - 1;
      const found = isFound(p.id);
      const program = piano ? 0 : found ? p.program || 0 : p.program >= 8 ? p.program : 53; // (53: voice "oohs", for a melody with no instrument)
      const name = piano ? (p.id === 'R' ? 'Right hand' : 'Left hand') : found ? 'Found: ' + (p.name || '').replace(/^found\s*:?\s*/i, '').replace(/^./, (c) => c.toUpperCase()) : p.name || 'Melody';
      const ev = [{ tick: 0, order: 0, data: meta(0x03, text(name)) }, { tick: 0, order: 1, data: [0xc0 | ch, program & 127] }];
      for (const n of m.notes) {
        if (n.hand !== p.id) continue;
        const v = Math.max(1, Math.min(127, Math.round(n.vel || 80)));
        ev.push({ tick: n.on, order: 4, data: [0x90 | ch, n.midi, v] });
        ev.push({ tick: Math.max(n.on + 1, n.off), order: 3, data: [0x80 | ch, n.midi, 0] });
      }
      if (p === wordsOn) for (const l of m.lyrics) ev.push({ tick: l.tick, order: 2, data: meta(0x05, text((l.brk ? '/' : '') + l.text + (l.joinNext ? '-' : ' '))) });
      if (p.id === (used.find((x) => x.id === 'R' || x.id === 'L') || {}).id) for (const e of m.pedal) ev.push({ tick: e.tick, order: 2, data: [0xb0, 64, e.down ? 127 : 0] });
      chunks.push(chunk(ev));
    }
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, chunks.length, (m.tpq >> 8) & 255, m.tpq & 255];
    return new Uint8Array(header.concat(...chunks));
  }

  // ---------------------------------------------------------------- undo
  const snapshot = () => JSON.stringify({ notes: M.notes, parts: M.parts, tempos: M.tempos, timeSigs: M.timeSigs, keySigs: M.keySigs, title: M.title, lyrics: M.lyrics, pedal: M.pedal, audioOffset });
  function restore(js) {
    const o = JSON.parse(js);
    if (o.audioOffset != null && o.audioOffset !== audioOffset) { audioOffset = o.audioOffset; saveRefOffset(); }
    delete o.audioOffset;
    Object.assign(M, o);
    segCache = null;
    sel.clear();
  }
  let before = null; // the state before the change in progress
  function begin() { before = snapshot(); }
  function commit() {
    if (before == null) return;
    const now = snapshot();
    if (now !== before) {
      undoStack.push(before);
      if (undoStack.length > 200) undoStack.shift();
      redoStack = [];
      changed();
    }
    before = null;
  }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); changed(); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); changed(); }
  function changed() {
    dirty = true;
    M.notes.sort((a, b) => a.on - b.on || a.midi - b.midi);
    segCache = null;
    saveDraftSoon();
    changedAt = Date.now();
    rescoreSoon();
    clearTimeout(autoSoon);
    autoSoon = setTimeout(autoSave, 2000);
    syncBar();
    draw();
  }

  // ---------------------------------------------------------------- drafts (unsaved work survives a crash or a close)
  const DRAFT = 'karambit.noteDraft';
  let draftTimer = 0;
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 1200);
  }
  function saveDraft() {
    clearTimeout(draftTimer);
    if (!M || !dirty) return;
    try { localStorage.setItem(DRAFT, JSON.stringify({ key: source.key, libId: source.libId, kind: source.kind, fresh: source.fresh, at: Date.now(), model: M })); } catch (e) { console.warn('The draft could not be kept:', e); }
  }
  function readDraft() { try { return JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch (e) { return null; } }
  const dropDraft = () => localStorage.removeItem(DRAFT);

  // ---------------------------------------------------------------- recordings to check by ear: the song, and a voice
  // (the song itself, say, and the singing alone, like the vocals.wav Song-to-melody leaves in tools/transcribe/out).
  // Both start at the same point, `audioOffset` seconds into them, at bar 1.
  const CH = {
    notes: { label: 'Notes', color: '#4f9dff', tip: 'The notes you\'ve written, played on the piano' },
    song: { label: 'Song', color: '#ffb547', tip: 'A recording of the song' },
    voice: { label: 'Voice', color: '#5fd1a5', tip: 'The singing on its own (the vocals.wav from Song-to-melody), or any second recording' },
  };
  // (buf: the decoded recording, which the editor plays on the notes' own audio clock; el: an audio element, for the piano view)
  const blankTrack = () => ({ el: null, buf: null, data: null, blob: null, rate: 44100, name: '', url: '' });
  const tracks = { song: blankTrack(), voice: blankTrack() };
  let audioOffset = 0;
  const loaded = () => ['song', 'voice'].filter((k) => tracks[k].data);
  const els = () => loaded().map((k) => tracks[k].el);
  const recKey = (k) => (k === 'song' ? source.libId : source.libId + '|voice');
  function refDb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('karambit-reference', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('audio', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function refStore(mode, fn) {
    const db = await refDb();
    return new Promise((res, rej) => {
      const t = db.transaction('audio', mode);
      const q = fn(t.objectStore('audio'));
      t.oncomplete = () => { db.close(); res(q && q.result); };
      t.onerror = () => { db.close(); rej(t.error); };
    });
  }
  async function loadTrack(k, blob, name) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    let buf;
    try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { ctx.close(); }
    clearTrack(k, false);
    const n = buf.length, ch = buf.numberOfChannels;
    const mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
    const t = tracks[k];
    t.data = mono; t.buf = buf; t.blob = blob; t.rate = buf.sampleRate; t.name = name;
    t.url = URL.createObjectURL(blob);
    t.el = new Audio(t.url);
    t.el.preload = 'auto';
    mix[k].on = true;
    syncRef();
    resize();
  }
  function clearTrack(k, forget) {
    const t = tracks[k];
    if (t.el) t.el.pause();
    if (t.url) URL.revokeObjectURL(t.url);
    tracks[k] = blankTrack();
    if (forget && source && source.libId) { refStore('readwrite', (s) => s.delete(recKey(k))).catch(() => {}); forgetHeat(k); }
    else if (heat[k]) heat[k] = null;
  }
  function clearRef(forget) { clearTrack('song', forget); clearTrack('voice', forget); syncRef(); resize(); }
  async function pickRef(file, k) {
    try {
      forgetHeat(k);
      await loadTrack(k, file, file.name);
      if (source.libId) await refStore('readwrite', (s) => s.put({ id: recKey(k), name: file.name, blob: file, offset: audioOffset }));
      if (play.on) { stopPlay(); startPlay(); }
      P.app.showToast(`<b>${esc(file.name)}</b> plays as the ${k === 'song' ? 'song' : 'voice'}. If it doesn't line up with the notes, change <b>Music starts at</b>.`, 6000);
    } catch (e) {
      console.error(e);
      P.app.showToast("That file couldn't be played: " + esc(e.message), 6000);
    }
  }
  async function loadKept(libId) {
    for (const k of ['song', 'voice']) {
      try {
        const r = await refStore('readonly', (s) => s.get(k === 'song' ? libId : libId + '|voice'));
        if (r && r.blob) { await loadTrack(k, r.blob, r.name); if (r.offset != null) audioOffset = r.offset; }
      } catch (e) { console.warn(e); }
    }
    syncRef();
  }
  const saveRefOffset = () => {
    if (!source.libId) return;
    for (const k of loaded()) refStore('readwrite', (s) => { const g = s.get(recKey(k)); g.onsuccess = () => { if (g.result) { g.result.offset = audioOffset; s.put(g.result); } }; }).catch(() => {});
  };

  // ---------------------------------------------------------------- what you hear: the notes, the song, the voice, each with its volume
  const mix = (() => {
    const d = { notes: { on: true, vol: 0.8 }, song: { on: true, vol: 0.8 }, voice: { on: true, vol: 0.8 }, found: { vol: 1 } }; // (found: the detected notes, against your own)
    try { const o = JSON.parse(localStorage.getItem('karambit.mix') || '{}'); for (const k in d) if (o[k] && typeof o[k] === 'object') Object.assign(d[k], o[k]); } catch (e) { /* the defaults */ }
    return d;
  })();
  const appLevel = () => Math.pow((S().opts.muted ? 0 : S().opts.volume == null ? 100 : S().opts.volume) / 100, 2); // (the app's own volume, as the toolbar sets it)
  const hearNotes = () => mix.notes.on;
  function applyMix() {
    P.Synth.setVolume(appLevel() * (mix.notes.on ? mix.notes.vol : 0));
    for (const k of loaded()) {
      tracks[k].el.volume = mix[k].on ? Math.min(1, mix[k].vol) : 0;
      if (play.rec[k]) play.rec[k].gain.gain.value = mix[k].on ? mix[k].vol : 0;
    }
    localStorage.setItem('karambit.mix', JSON.stringify(mix));
    syncMix();
  }
  const restoreVolume = () => P.Synth.setVolume(appLevel());
  // The channels, in the editor (with a button to choose each recording) and on the piano view's bar
  function mixHtml(full) {
    return Object.entries(CH).map(([k, c]) => `<span class="ne-ch" data-ch="${k}" style="--ch:${c.color}">` +
      `<button class="ne-ch-on" title="${esc(c.tip)}. Click to hear it or not (key ${Object.keys(CH).indexOf(k) + 1})"><i class="dot"></i>${c.label}</button>` +
      (full && k !== 'notes' ? `<span class="ne-ch-name"></span><button class="ne-ch-pick" title="Choose a recording for the ${c.label.toLowerCase()} (MP3, WAV...). You can also drop it on the editor">Choose…</button><button class="ne-ch-drop ne-icon" title="Take this recording away">✕</button>` : '') +
      (full && k === 'notes' ? `<select class="ne-sound" title="The sound the notes play with" aria-label="The notes' sound">${Object.entries(P.Synth.voices).map(([v, nm]) => `<option value="${v}">${esc(nm)}</option>`).join('')}</select>` : '') +
      `<input class="ne-ch-vol" type="range" min="0" max="100" aria-label="${c.label} volume" title="${c.label} volume"></span>`).join('');
  }
  // The notes' sound: its own in the editor (the grand piano to start with), the app's back when you leave
  let noteSound = localStorage.getItem('karambit.neSound') || 'grand';
  let appVoice = null;
  async function useSound(key) {
    let ok = await P.Synth.setVoice(key);
    if (!ok) { P.app.showToast("The recorded grand piano isn't installed, so the notes play with Karambit's own piano.", 5000); key = 'piano'; await P.Synth.setVoice(key); }
    noteSound = key;
    localStorage.setItem('karambit.neSound', key);
    syncMix();
  }
  function syncMix() {
    document.querySelectorAll('.ne-sound').forEach((el) => { el.value = noteSound; });
    document.querySelectorAll('.ne-ch').forEach((el) => {
      const k = el.dataset.ch, has = k === 'notes' || !!tracks[k].data;
      el.classList.toggle('off', !mix[k].on);
      el.classList.toggle('empty', !has);
      el.querySelector('.ne-ch-on').disabled = !has;
      const v = el.querySelector('.ne-ch-vol');
      v.value = Math.round(mix[k].vol * 100);
      v.disabled = !has || !mix[k].on;
      v.hidden = !has && !!el.querySelector('.ne-ch-pick');
      const nm = el.querySelector('.ne-ch-name');
      if (nm) { nm.textContent = has ? tracks[k].name : ''; nm.title = tracks[k].name; nm.hidden = !has; }
      const dr = el.querySelector('.ne-ch-drop');
      if (dr) dr.hidden = !has;
      const pk = el.querySelector('.ne-ch-pick');
      if (pk) pk.textContent = has ? 'Change' : 'Choose…';
    });
  }
  function toggleCh(k) {
    if (k !== 'notes' && !tracks[k].data) return;
    mix[k].on = !mix[k].on;
    applyMix();
  }
  function wireMix(root) {
    root.onclick = (e) => {
      const ch = e.target.closest('.ne-ch');
      if (!ch) return;
      const k = ch.dataset.ch;
      if (e.target.closest('.ne-ch-on')) toggleCh(k);
      else if (e.target.closest('.ne-ch-pick')) { pickFor = k; $('neRefFile').click(); }
      else if (e.target.closest('.ne-ch-drop')) { if (confirm(`Take the ${CH[k].label.toLowerCase()} recording away from this song?`)) { clearTrack(k, true); syncRef(); resize(); } }
      const b = e.target.closest('button');
      if (b) b.blur();
    };
    root.onchange = (e) => { if (e.target.matches('.ne-sound')) { useSound(e.target.value).then(() => preview(60)); e.target.blur(); } };
    root.oninput = (e) => {
      const v = e.target.closest('.ne-ch-vol');
      if (v) { mix[v.closest('.ne-ch').dataset.ch].vol = +v.value / 100; applyMix(); }
    };
    root.addEventListener('keydown', (e) => { if (e.target.matches('input[type=range]')) e.stopPropagation(); });
  }
  let pickFor = 'song';

  function syncRef() {
    $('neOffWrap').hidden = !loaded().length;
    $('neRefOff').value = audioOffset.toFixed(2);
    if (isOpen() || peek.on) applyMix();
    if (M && !finding) { syncFind(); syncCheck(); }
  }

  // ---------------------------------------------------------------- playback
  // The recordings start on the same audio clock as the notes, sample for sample: an audio element seeking in an
  // MP3 lands only near the spot, and late, so jumping about used to leave them out of step.
  const play = { on: false, ctx: null, t0: 0, s0: 0, next: 0, raf: 0, clickNext: 0, rec: {} };
  function startPlay() {
    if (play.on || !M) return;
    P.Synth.ensure();
    const ctx = P.Synth.ctx;
    play.on = true;
    play.ctx = ctx;
    play.t0 = ctx.currentTime + 0.06;
    play.s0 = tickToSec(playhead);
    play.next = playhead;
    play.clickNext = null;
    const at = play.s0 + audioOffset; // (where in the recordings the playhead is: before they start, if below 0)
    play.rec = {};
    for (const k of loaded()) {
      const t = tracks[k];
      if (!t.buf || at >= t.buf.duration) continue;
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = t.buf;
      gain.gain.value = mix[k].on ? mix[k].vol : 0;
      src.connect(gain).connect(ctx.destination);
      src.start(play.t0 + Math.max(0, -at), Math.max(0, at));
      play.rec[k] = { src, gain };
    }
    syncBar();
    play.raf = requestAnimationFrame(tickPlay);
  }
  function stopPlay() {
    if (!play.on) return;
    play.on = false;
    cancelAnimationFrame(play.raf);
    for (const r of Object.values(play.rec)) { try { r.src.stop(); } catch (e) { /* not started */ } r.src.disconnect(); r.gain.disconnect(); }
    play.rec = {};
    P.Synth.stopAll && P.Synth.stopAll();
    syncBar();
    beatDot();
    draw();
  }
  function tickPlay() {
    if (!play.on) return;
    const ctx = play.ctx;
    const sec = play.s0 + Math.max(0, ctx.currentTime - play.t0);
    playhead = secToTick(sec);
    // notes starting in the next quarter second, on the audio clock
    const until = secToTick(sec + 0.25);
    for (const n of M.notes) {
      if (n.on < play.next) continue;
      if (n.on >= until) break;
      if (muted.has(n.hand) || hid.has(n.hand) || !hearNotes()) continue;
      const when = play.t0 + (tickToSec(n.on) - play.s0);
      const vel = (n.vel || 80) * (isFound(n.hand) ? mix.found.vol : 1);
      if (vel >= 1) P.Synth.play(n.midi, tickToSec(n.off) - tickToSec(n.on), vel, when);
    }
    if (metronome) {
      const beat = M.tpq * 4 / ((barsTo(until).slice(-1)[0] || { den: 4 }).den || 4);
      let b = play.clickNext == null ? Math.ceil(play.next / beat) * beat : play.clickNext;
      const bars = barsTo(until + beat);
      for (; b < until; b += beat) {
        const accent = bars.some((x) => Math.abs(x.tick - b) < 1);
        P.Synth.click(accent, play.t0 + (tickToSec(b) - play.s0));
      }
      play.clickNext = b;
    }
    play.next = until;
    // keep the playhead in view
    if (PV()) view.scrollTick = playhead;
    else {
      const W = canvasW(), x = xOf(playhead);
      if (x > W - 80 || x < KEYW) view.scrollTick = Math.max(0, playhead - ((W - KEYW) * 0.15 * M.tpq) / view.ppq);
    }
    if (playhead > songEnd() + M.tpq * 4 && !els().length) { stopPlay(); return; }
    if (els().length && loaded().every((k) => sec + audioOffset > tracks[k].buf.duration) && playhead > songEnd()) { stopPlay(); return; }
    $('neTime').textContent = timeText();
    syncBpm();
    beatDot();
    draw();
    play.raf = requestAnimationFrame(tickPlay);
  }
  // The red dot beside Tempo flashes on every beat while playing (bigger on beat 1 of the bar)
  let dotWas = '';
  function beatDot() {
    const dot = $('neBeatDot');
    let glow = 0, big = false;
    if (play.on && playhead >= 0) {
      const bar = barsTo(playhead + 1).filter((b) => b.tick <= playhead + 1e-6).pop();
      if (bar) {
        const beat = (playhead - bar.tick) / (M.tpq * 4 / (bar.den || 4));
        glow = Math.exp(-(beat - Math.floor(beat)) * 7);
        big = Math.floor(beat) === 0;
      }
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
  function bpmAt(tick) {
    let u = (M.tempos[0] || { uspq: 500000 }).uspq;
    for (const t of M.tempos) if (t.tick <= tick + 1e-6) u = t.uspq;
    return 6e7 / u;
  }
  function syncBpm() {
    if (!M || !$('neTempo')) return;
    if (document.activeElement !== $('neTempo')) $('neTempo').value = Math.round(bpmAt(playhead));
    $('neTempo').title = M.tempos.length > 1 ? 'The tempo where the playhead is (the song changes speed: Tempos lists them all)' : 'The speed, in beats per minute';
    const pop = $('neTempoPop');
    if (pop && !pop.hidden) { const now = sectionAt(playhead); pop.querySelectorAll('.ne-tsec').forEach((r) => r.classList.toggle('now', +r.dataset.i === now)); }
  }
  function timeText() {
    const s = tickToSec(playhead);
    const bars = barsTo(playhead);
    const b = bars.filter((x) => x.tick <= playhead + 1e-6).length;
    return `Bar ${b} · ${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`;
  }

  // ---------------------------------------------------------------- drawing
  // Two layouts of the same notes: the roll (time across, the keyboard down the left) and the piano (the keyboard
  // along the bottom and the notes falling onto it, the way Karambit shows songs). Everything below works in both
  // through these few functions: where a note is drawn, and which tick and key a point on the screen means.
  let cv, g, dpr = 1;
  let layout = localStorage.getItem('karambit.neLayout') === 'piano' ? 'piano' : 'roll';
  const PV = () => layout === 'piano';
  const canvasW = () => cv.width / dpr, canvasH = () => cv.height / dpr;
  // the roll
  const waveH = () => loaded().length * WAVE_H;
  const top0 = () => RULER + waveH();
  const xOf = (tick) => KEYW + ((tick - view.scrollTick) * view.ppq) / M.tpq;
  const tickAt = (x) => view.scrollTick + ((x - KEYW) * M.tpq) / view.ppq;
  const yOf = (midi) => top0() + (HI - midi) * view.row - view.scrollY;
  const midiAt = (y) => HI - Math.floor((y - top0() + view.scrollY) / view.row);
  // the piano: bar numbers and the recordings in columns on the left, the keys along the bottom
  const GUT = 40, WAVE_W = 46;
  const WHITES = [];
  const WB = {}; // white keys below each key
  for (let m = LO; m <= HI; m++) { WB[m] = WHITES.length; if (!isBlack(m)) WHITES.push(m); }
  const nx0 = () => GUT + loaded().length * WAVE_W;
  const kbH = () => Math.max(70, Math.min(120, canvasH() * 0.17));
  const hitY = () => canvasH() - kbH(); // where the notes meet the keys
  const ww = () => (canvasW() - nx0()) / WHITES.length;
  function keyX(m) {
    const w = ww();
    if (!isBlack(m)) return { x: nx0() + WB[m] * w, w };
    const bw = w * 0.62;
    return { x: nx0() + WB[m] * w - bw / 2, w: bw };
  }
  // (on the keyboard itself, a black key is only as long as it's drawn: below it is the white key's)
  function keyAtX(x, y) {
    const onBlack = y == null || y < hitY() + 1 + kbH() * 0.62;
    if (onBlack) for (let m = LO; m <= HI; m++) if (isBlack(m)) { const k = keyX(m); if (x >= k.x && x < k.x + k.w) return m; }
    const i = Math.max(0, Math.min(WHITES.length - 1, Math.floor((x - nx0()) / ww())));
    return WHITES[i];
  }
  const yOfT = (tick) => hitY() - ((tick - view.scrollTick) * view.ppq) / M.tpq;
  const tickAtY = (y) => view.scrollTick + ((hitY() - y) * M.tpq) / view.ppq;
  // both
  const tickAtP = (p) => (PV() ? tickAtY(p.y) : tickAt(p.x));
  const midiAtP = (p) => (PV() ? keyAtX(p.x, p.y >= hitY() ? p.y : null) : midiAt(p.y));
  function region(p) {
    if (PV()) return p.x < nx0() ? 'time' : p.y >= hitY() ? 'keys' : 'notes';
    if (p.y < top0()) return p.x >= KEYW ? 'time' : 'corner';
    return p.x < KEYW ? 'keys' : 'notes';
  }
  function noteBox(n) {
    if (PV()) {
      const k = keyX(n.midi), y1 = yOfT(n.off), y2 = yOfT(n.on);
      return { x: k.x + 1, y: y1, w: Math.max(3, k.w - 2), h: Math.max(3, y2 - y1 - 1) };
    }
    const x = xOf(n.on);
    return { x, y: yOf(n.midi) + 1, w: Math.max(3, xOf(n.off) - x - 1), h: view.row - 2 };
  }
  // (near the end of the note: drag there to stretch it; the right end in the roll, the top on the piano)
  function nearEnd(n, p) {
    const b = noteBox(n);
    return PV() ? p.y - b.y < Math.min(8, b.h / 3) : b.x + b.w - p.x < Math.min(8, b.w / 3);
  }
  const colorOf = (hand) => (isFound(hand) ? FOUND_COLOR[hand[1]] || '#c08cff' : P.Renderer && P.Renderer.partColor ? P.Renderer.partColor(hand) : hand === 'L' ? '#ff9a4d' : '#4f9dff');
  function resize() {
    if (!cv) return;
    const box = cv.parentElement.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(box.width * dpr);
    cv.height = Math.round(box.height * dpr);
    cv.style.width = box.width + 'px';
    cv.style.height = box.height + 'px';
    clampScroll();
    // (painted now, not on the next frame: a canvas is blank once its size is set, and would show black till then)
    if (M) paint();
  }
  function clampScroll() {
    if (!PV()) {
      const rollH = canvasH() - top0();
      view.scrollY = Math.max(0, Math.min(view.scrollY, (HI - LO + 1) * view.row - rollH));
    }
    const [a, b] = viewTicks();
    view.scrollTick = Math.max(0, Math.min(view.scrollTick, totalTicks() + M.tpq * 4 - (b - a) * 0.5));
    // (the playhead where the keys meet the notes: the left edge of the roll, the top of the keyboard)
    if (opt.follow && M && !play.on && !(drag && drag.kind === 'seek')) { playhead = view.scrollTick; if ($('neTime')) $('neTime').textContent = timeText(); syncBpm(); }
  }
  function setLayout(l) {
    if (l === layout) return;
    layout = l;
    localStorage.setItem('karambit.neLayout', l);
    // (the playhead stays in view)
    if (opt.follow) view.scrollTick = playhead;
    else if (PV()) view.scrollTick = Math.max(0, playhead - M.tpq);
    else view.scrollTick = Math.max(0, playhead - M.tpq * 2);
    hoverKey = null;
    clampScroll();
    syncBar();
    draw();
  }
  let drawQueued = false;
  function draw() {
    if (drawQueued || !cv || !M) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; paint(); });
  }
  function paint() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (PV()) paintPiano(); else paintRoll();
    paintOverview();
  }
  // The check's mark on a note it doubts: red, not heard in the recording; yellow, faint (on the path just drawn)
  function markNote(n) {
    const cs = check && copt.marks ? noteScore.get(n) : undefined;
    if (cs == null || cs >= HEARD) return false;
    g.globalAlpha = 1; g.setLineDash([]);
    g.lineWidth = cs < FAINT ? 2 : 1.25; g.strokeStyle = cs < FAINT ? '#ff5252' : 'rgba(255,201,77,0.75)'; g.stroke();
    return true;
  }
  function paintNote(n, b, label) {
    const fd = isFound(n.hand);
    // (a ghost: a faint outline to draw over)
    if (fd && ghosts()) {
      g.globalAlpha = (muted.has(n.hand) ? 0.4 : 1) * (0.1 + 0.15 * Math.min(1, (n.vel || 80) / 110));
      g.fillStyle = colorOf(n.hand);
      roundRect(b.x, b.y, b.w, b.h, Math.min(4, b.w / 3, b.h / 3));
      g.fill();
      g.globalAlpha = muted.has(n.hand) ? 0.3 : 0.7;
      g.lineWidth = 1; g.strokeStyle = colorOf(n.hand); g.setLineDash([2, 3]); g.stroke(); g.setLineDash([]);
      g.globalAlpha = 1;
      markNote(n);
      return;
    }
    g.globalAlpha = (muted.has(n.hand) ? 0.35 : 1) * (fd ? 0.3 + 0.45 * Math.min(1, (n.vel || 80) / 110) : 1);
    g.fillStyle = colorOf(n.hand);
    roundRect(b.x, b.y, b.w, b.h, Math.min(4, b.w / 3, b.h / 3));
    g.fill();
    // (a found note: a suggestion, outlined in its colour, fainter the less sure the guess)
    if (fd && !sel.has(n)) { g.globalAlpha = muted.has(n.hand) ? 0.35 : 1; g.lineWidth = 1.5; g.strokeStyle = colorOf(n.hand); g.setLineDash([3, 2]); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; markNote(n); if (label) { g.fillStyle = 'rgba(8,12,24,0.85)'; label(); } return; }
    if (sel.has(n)) { g.lineWidth = 2; g.strokeStyle = '#ffffff'; g.stroke(); }
    else if (markNote(n)) { /* (marked by the check) */ }
    else { g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,0.45)'; g.stroke(); }
    if (label) { g.fillStyle = 'rgba(8,12,24,0.85)'; label(); }
    g.globalAlpha = 1;
  }
  function paintBand() {
    if (!drag || drag.kind !== 'band') return;
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
    g.fillStyle = 'rgba(79,157,255,0.12)'; g.strokeStyle = 'rgba(79,157,255,0.8)'; g.lineWidth = 1;
    g.fillRect(x, y, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
    g.strokeRect(x + 0.5, y + 0.5, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
  }
  // Keys outside the song's key, dimmed when that's on (the key at the start of the view)
  let scaleDim = localStorage.getItem('karambit.neScale') === '1';
  function outOfKey() {
    if (!scaleDim) return () => false;
    const at = PV() ? tickAtY(hitY()) : tickAt(KEYW);
    let k = M.keySigs[0] || { fifths: 0 };
    for (const x of M.keySigs) if (x.tick <= at) k = x;
    const tonic = (((k.fifths * 7) % 12) + 12) % 12; // (the major key with this signature; its minor has the same notes)
    const pcs = new Set([0, 2, 4, 5, 7, 9, 11].map((d) => (tonic + d) % 12));
    return (m) => !pcs.has(m % 12);
  }
  const DIM = 'rgba(0,0,0,0.5)';
  function paintRoll() {
    const W = canvasW(), H = canvasH();
    g.fillStyle = '#14161d';
    g.fillRect(0, 0, W, H);
    const t0 = tickAt(KEYW), t1 = tickAt(W);
    const T = top0();
    const out = outOfKey();
    // rows
    g.save();
    g.beginPath(); g.rect(KEYW, T, W - KEYW, H - T); g.clip();
    for (let m = HI; m >= LO; m--) {
      const y = yOf(m);
      if (y > H || y + view.row < T) continue;
      g.fillStyle = isBlack(m) ? '#101218' : '#191c25';
      g.fillRect(KEYW, y, W - KEYW, view.row);
      if (out(m)) { g.fillStyle = DIM; g.fillRect(KEYW, y, W - KEYW, view.row); }
      if (m % 12 === 0) { g.fillStyle = '#2a2f3d'; g.fillRect(KEYW, y + view.row - 1, W - KEYW, 1); }
    }
    // the grid: bars, beats and the snap
    const bars = barsTo(t1 + M.tpq * 8);
    const sn = snapTicks();
    for (const b of bars) {
      if (b.tick + b.len < t0) continue;
      if (b.tick > t1) break;
      const beat = (M.tpq * 4) / b.den;
      if (snapDiv && (sn * view.ppq) / M.tpq >= 8) for (let t = b.tick; t < b.tick + b.len; t += sn) { g.fillStyle = 'rgba(255,255,255,0.035)'; g.fillRect(Math.round(xOf(t)), T, 1, H - T); }
      for (let t = b.tick; t < b.tick + b.len; t += beat) { g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(Math.round(xOf(t)), T, 1, H - T); }
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(Math.round(xOf(b.tick)), T, 1, H - T);
    }
    paintHeatRoll(t0, t1);
    // the end of the music
    const end = songEnd();
    if (end > 0) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(Math.max(KEYW, xOf(end)), T, W, H - T); }
    // notes
    const small = view.row < 11;
    g.font = `600 ${Math.min(11, view.row - 3)}px "Segoe UI", system-ui, sans-serif`;
    g.textBaseline = 'middle';
    for (const n of M.notes) {
      if (n.off < t0) continue;
      if (n.on > t1) break;
      if (hid.has(n.hand)) continue;
      const b = noteBox(n);
      if (b.y > H || b.y + view.row < T) continue;
      paintNote(n, b, !small && b.w > 24 ? () => g.fillText(nameOf(n.midi), b.x + 4, b.y + b.h / 2 + 0.5) : null);
    }
    paintBand();
    g.restore();
    // the keyboard
    g.save();
    g.beginPath(); g.rect(0, T, KEYW, H - T); g.clip();
    const lit = litKeys();
    for (let m = HI; m >= LO; m--) {
      const y = yOf(m);
      if (y > H || y + view.row < T) continue;
      const blk = isBlack(m);
      g.fillStyle = lit.has(m) ? lit.get(m) : hoverKey === m ? '#7fb5ff' : blk ? '#1c1e25' : '#eceae4';
      g.fillRect(0, y, blk ? KEYW * 0.62 : KEYW, view.row);
      if (blk) { g.fillStyle = '#eceae4'; g.fillRect(KEYW * 0.62, y, KEYW * 0.38, view.row); }
      if (out(m) && !lit.has(m)) { g.fillStyle = DIM; g.fillRect(0, y, KEYW, view.row); }
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, y + view.row - 1, KEYW, 1);
      if (m % 12 === 0 && view.row >= 9) {
        g.fillStyle = '#20242e'; g.font = `600 ${Math.min(10, view.row - 2)}px "Segoe UI", system-ui, sans-serif`;
        g.textBaseline = 'middle'; g.textAlign = 'right';
        g.fillText(nameOf(m), KEYW - 4, y + view.row / 2);
        g.textAlign = 'left';
      }
    }
    g.restore();
    // the recordings' waveforms
    loaded().forEach((k, i) => paintWave(W, k, RULER + i * WAVE_H));
    // the ruler: bar numbers
    g.fillStyle = '#1d2029';
    g.fillRect(0, 0, W, RULER);
    g.fillStyle = '#2b2f3b'; g.fillRect(0, RULER - 1, W, 1);
    g.font = '600 11px "Segoe UI", system-ui, sans-serif';
    g.textBaseline = 'middle';
    bars.forEach((b, i) => {
      if (b.tick + b.len < t0 || b.tick > t1) return;
      const x = xOf(b.tick);
      if (x < KEYW - 1) return;
      g.fillStyle = '#596075'; g.fillRect(Math.round(x), 8, 1, RULER - 8);
      g.fillStyle = '#aab1c4'; g.fillText(String(i + 1), x + 4, RULER / 2);
    });
    if (tSel >= 0 && sections()[tSel]) { const x = sections()[tSel]; g.fillStyle = 'rgba(255,210,77,0.28)'; g.fillRect(Math.max(KEYW, xOf(x.a)), 0, Math.max(0, xOf(x.b) - Math.max(KEYW, xOf(x.a))), RULER - 1); }
    g.fillStyle = '#1d2029'; g.fillRect(0, 0, KEYW, RULER);
    g.fillStyle = '#7b8296'; g.font = '600 10px "Segoe UI", system-ui, sans-serif'; g.fillText('BAR', 8, RULER / 2);
    // the playhead
    const px = xOf(playhead);
    if (px >= KEYW && px <= W) {
      g.fillStyle = '#ff5468';
      g.fillRect(Math.round(px) - 1, 0, 2, H);
      g.beginPath(); g.moveTo(px - 6, 0); g.lineTo(px + 6, 0); g.lineTo(px, 8); g.closePath(); g.fill();
    }
  }
  // The keys sounding at the playhead, in their part's colour (lit on the keyboard, like Karambit does)
  function litKeys() {
    const out = new Map();
    for (const n of M.notes) {
      if (n.on > playhead) break;
      if (n.off > playhead && !muted.has(n.hand) && !hid.has(n.hand)) out.set(n.midi, colorOf(n.hand));
    }
    return out;
  }
  function paintPiano() {
    const W = canvasW(), H = canvasH();
    const X0 = nx0(), HY = hitY();
    g.fillStyle = '#14161d';
    g.fillRect(0, 0, W, H);
    const t0 = tickAtY(HY), t1 = tickAtY(0);
    g.save();
    g.beginPath(); g.rect(X0, 0, W - X0, HY); g.clip();
    // a column for each key: the black keys' darker, a line between B and C and between E and F
    // (and the keys outside the song's key dimmed, when that's on)
    const out = outOfKey();
    for (const m of WHITES) if (out(m)) { const k = keyX(m); g.fillStyle = DIM; g.fillRect(k.x, 0, k.w, HY); }
    for (let m = LO; m <= HI; m++) {
      const k = keyX(m);
      if (isBlack(m)) { g.fillStyle = out(m) ? '#0a0b0f' : '#181c26'; g.fillRect(k.x, 0, k.w, HY); }
      else if (m % 12 === 0 || m % 12 === 5) { g.fillStyle = m % 12 === 0 ? '#2a2f3d' : '#1f2330'; g.fillRect(Math.round(k.x), 0, 1, HY); }
    }
    // the grid: bars, beats and the snap, across
    const bars = barsTo(t1 + M.tpq * 8);
    const sn = snapTicks();
    for (const b of bars) {
      if (b.tick + b.len < t0) continue;
      if (b.tick > t1) break;
      const beat = (M.tpq * 4) / b.den;
      if (snapDiv && (sn * view.ppq) / M.tpq >= 8) for (let t = b.tick; t < b.tick + b.len; t += sn) { g.fillStyle = 'rgba(255,255,255,0.035)'; g.fillRect(X0, Math.round(yOfT(t)), W - X0, 1); }
      for (let t = b.tick; t < b.tick + b.len; t += beat) { g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(X0, Math.round(yOfT(t)), W - X0, 1); }
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(X0, Math.round(yOfT(b.tick)), W - X0, 1);
    }
    paintHeatPiano(t0, t1);
    const end = songEnd();
    if (end > 0) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(X0, 0, W - X0, Math.min(HY, yOfT(end))); }
    // notes
    g.font = '600 10px "Segoe UI", system-ui, sans-serif';
    g.textBaseline = 'bottom'; g.textAlign = 'center';
    for (const n of M.notes) {
      if (n.off < t0) continue;
      if (n.on > t1) break;
      if (hid.has(n.hand)) continue;
      const b = noteBox(n);
      paintNote(n, b, b.h > 15 && b.w > 15 ? () => g.fillText(nameOf(n.midi).replace(/-?\d+$/, ''), b.x + b.w / 2, b.y + b.h - 2) : null);
    }
    g.textAlign = 'left';
    paintBand();
    // the playhead
    const py = yOfT(playhead);
    if (py >= 0 && py <= HY) { g.fillStyle = '#ff5468'; g.fillRect(X0, Math.round(py) - 1, W - X0, 2); }
    g.restore();
    // the keyboard
    const lit = litKeys();
    const kh = H - HY;
    g.fillStyle = '#0b0c10'; g.fillRect(X0, HY, W - X0, kh);
    for (const m of WHITES) {
      const k = keyX(m);
      g.fillStyle = lit.has(m) ? lit.get(m) : hoverKey === m ? '#bcd6ff' : '#eceae4';
      g.fillRect(k.x + 0.5, HY + 1, k.w - 1, kh - 2);
      if (out(m) && !lit.has(m)) { g.fillStyle = 'rgba(20,22,29,0.55)'; g.fillRect(k.x + 0.5, HY + 1, k.w - 1, kh - 2); }
      if (m % 12 === 0 && k.w > 9) {
        g.fillStyle = '#7b8296'; g.font = `600 ${Math.min(10, k.w - 2)}px "Segoe UI", system-ui, sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'bottom';
        g.fillText(nameOf(m), k.x + k.w / 2, H - 4);
        g.textAlign = 'left';
      }
    }
    for (let m = LO; m <= HI; m++) {
      if (!isBlack(m)) continue;
      const k = keyX(m);
      g.fillStyle = lit.has(m) ? lit.get(m) : hoverKey === m ? '#4d6fa8' : out(m) ? '#0d0e12' : '#1c1e25';
      g.fillRect(k.x, HY + 1, k.w, kh * 0.62);
    }
    g.fillStyle = '#ff5468'; g.fillRect(X0, HY - 1, W - X0, 2);
    // on the left: the bar numbers, then the recordings, time going up like the notes
    g.fillStyle = '#1d2029'; g.fillRect(0, 0, GUT, H);
    if (tSel >= 0 && sections()[tSel]) { const x = sections()[tSel]; const ya = Math.min(HY, yOfT(x.a)), yb = Math.max(0, yOfT(x.b)); g.fillStyle = 'rgba(255,210,77,0.28)'; g.fillRect(0, yb, GUT - 1, Math.max(0, ya - yb)); }
    g.fillStyle = '#2b2f3b'; g.fillRect(GUT - 1, 0, 1, H);
    g.font = '600 11px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'bottom';
    bars.forEach((b, i) => {
      if (b.tick + b.len < t0 || b.tick > t1) return;
      const y = yOfT(b.tick);
      if (y > HY + 1) return;
      g.fillStyle = '#596075'; g.fillRect(14, Math.round(y), GUT - 14, 1);
      g.fillStyle = '#aab1c4'; g.fillText(String(i + 1), 6, y - 2);
    });
    loaded().forEach((k, i) => paintWaveV(k, GUT + i * WAVE_W, HY));
    g.fillStyle = '#1d2029'; g.fillRect(0, HY, X0, H - HY);
    g.fillStyle = '#7b8296'; g.font = '600 9px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center';
    g.fillText('BAR', GUT / 2, HY + 14);
    loaded().forEach((k, i) => g.fillText(CH[k].label.toUpperCase(), GUT + i * WAVE_W + WAVE_W / 2, HY + 14));
    g.textAlign = 'left';
  }
  function paintWave(W, k, y0) {
    const h = WAVE_H, t = tracks[k];
    g.fillStyle = '#0e1016'; g.fillRect(KEYW, y0, W - KEYW, h);
    g.fillStyle = '#1d2029'; g.fillRect(0, y0, KEYW, h);
    g.fillStyle = '#7b8296'; g.font = '600 10px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle';
    g.fillText(CH[k].label.toUpperCase(), 8, y0 + h / 2);
    const mid = y0 + h / 2;
    g.fillStyle = CH[k].color;
    g.globalAlpha = mix[k].on ? 1 : 0.3;
    for (let x = KEYW; x < W; x++) {
      const [lo, hi] = peak(t, tickAt(x), tickAt(x + 1));
      const top = mid - hi * (h / 2 - 3), bot = mid - lo * (h / 2 - 3);
      if (hi || lo) g.fillRect(x, top, 1, Math.max(1, bot - top));
    }
    g.globalAlpha = 1;
    g.fillStyle = '#2b2f3b'; g.fillRect(0, y0 + h - 1, W, 1);
  }
  // (the same, standing up: a column with time going up)
  function paintWaveV(k, x0, HY) {
    const w = WAVE_W, t = tracks[k], mid = x0 + w / 2;
    g.fillStyle = '#0e1016'; g.fillRect(x0, 0, w, HY);
    g.fillStyle = CH[k].color;
    g.globalAlpha = mix[k].on ? 1 : 0.3;
    for (let y = 0; y < HY; y++) {
      const [lo, hi] = peak(t, tickAtY(y + 1), tickAtY(y));
      const a = mid + lo * (w / 2 - 3), b = mid + hi * (w / 2 - 3);
      if (hi || lo) g.fillRect(a, y, Math.max(1, b - a), 1);
    }
    g.globalAlpha = 1;
    g.fillStyle = '#2b2f3b'; g.fillRect(x0 + w - 1, 0, 1, HY);
  }
  // the loudest and quietest sample of a recording between two ticks
  function peak(t, ta, tb) {
    const d = t.data, rate = t.rate;
    const a = (tickToSec(ta) + audioOffset) * rate, b = (tickToSec(tb) + audioOffset) * rate;
    if (b < 0 || a >= d.length) return [0, 0];
    const i0 = Math.max(0, Math.floor(a)), i1 = Math.min(d.length, Math.ceil(b));
    const step = Math.max(1, Math.floor((i1 - i0) / 48));
    let lo = 0, hi = 0;
    for (let i = i0; i < i1; i += step) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    return [lo, hi];
  }
  function roundRect(x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  // ---------------------------------------------------------------- mouse
  let drag = null;
  let hoverKey = null;
  // the note under a point (a black key's note before the white one beside it, where they overlap on the piano)
  const ghosts = () => fopt.ghost;
  function noteAt(p, wantGhost) {
    const t = tickAtP(p);
    let best = null, bw = Infinity;
    for (let i = M.notes.length - 1; i >= 0; i--) {
      const n = M.notes[i];
      if (hid.has(n.hand) || (ghosts() && isFound(n.hand) !== !!wantGhost)) continue; // (ghosts are drawn over, not picked up)
      if (n.off < t - M.tpq * 2 || n.on > t + M.tpq * 2) continue;
      const b = noteBox(n);
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && b.w < bw) { best = n; bw = b.w; }
    }
    return best;
  }
  const preview = (midi) => { if (!play.on) P.Synth.play(midi, 0.35, 80); };
  function pos(e) { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  const seekTick = (p) => Math.max(0, snapDiv ? snap(tickAtP(p)) : tickAtP(p));

  function onDown(e) {
    if (!M) return;
    cv.focus();
    const p = pos(e);
    // the middle button: drag the view around
    if (e.button === 1) {
      e.preventDefault();
      drag = { kind: 'pan', start: p, st: view.scrollTick, sy: view.scrollY };
      cv.setPointerCapture(e.pointerId);
      cv.style.cursor = 'grabbing';
      return;
    }
    const where = region(p);
    // the bar numbers and the recordings: move the playhead (and drag to scrub)
    if (where === 'time') {
      if (play.on) stopPlay();
      playhead = seekTick(p);
      drag = { kind: 'seek' };
      cv.setPointerCapture(e.pointerId);
      syncBar(); draw();
      return;
    }
    if (where === 'corner') return;
    // the keyboard: hear the key
    if (where === 'keys') { const m = midiAtP(p); if (m >= LO && m <= HI) P.Synth.play(m, 0.5, 85); return; }
    // Alt+click a ghost: the same note, in the part you're drawing in
    if (e.altKey && e.button === 0 && ghosts()) {
      const gh = noteAt(p, true);
      if (gh) {
        const into = isFound(drawPart) ? 'R' : drawPart;
        begin();
        const n = { midi: gh.midi, on: gh.on, off: gh.off, hand: into, vel: 80 };
        M.notes.push(n);
        commit();
        sel = new Set([n]);
        preview(n.midi);
        draw(); syncBar();
        return;
      }
    }
    const hit = noteAt(p);
    if (e.button === 2) {
      // right-click: delete (the selection, if the note is in it)
      if (hit) { begin(); const gone = sel.has(hit) ? new Set(sel) : new Set([hit]); M.notes = M.notes.filter((n) => !gone.has(n)); sel.clear(); commit(); }
      return;
    }
    cv.setPointerCapture(e.pointerId);
    if (!hit) {
      // (a second click on empty space, soon after and close to the first, is a double-click)
      const now = performance.now();
      const dbl = lastEmpty && now - lastEmpty.t < 400 && Math.abs(p.x - lastEmpty.x) < 6 && Math.abs(p.y - lastEmpty.y) < 6;
      lastEmpty = dbl ? null : { t: now, x: p.x, y: p.y };
      if (tool === 'draw' || dbl) {
        // a new note, where clicked, as long as the last one: drag to move it into place before letting go (or
        // nudge it with the arrow keys); its end, dragged afterwards, makes it longer
        const m = midiAtP(p);
        if (m < LO || m > HI) return;
        begin();
        const on = Math.max(0, snapFloor(tickAtP(p)));
        const len = newLen();
        const n = { midi: m, on, off: on + len, hand: drawPart, vel: 80 };
        M.notes.push(n);
        M.notes.sort((a, b) => a.on - b.on || a.midi - b.midi);
        sel = new Set([n]);
        preview(m);
        drag = { kind: 'move', anchor: n, start: p, orig: [[n, n.on, n.off, n.midi]], lastMidi: m, created: true };
        draw();
        return;
      }
      // a box to select notes
      if (!e.shiftKey) sel.clear();
      drag = { kind: 'band', x0: p.x, y0: p.y, x1: p.x, y1: p.y, base: new Set(sel) };
      draw();
      return;
    }
    if (e.shiftKey) { if (sel.has(hit)) sel.delete(hit); else sel.add(hit); draw(); syncBar(); return; }
    if (!sel.has(hit)) sel = new Set([hit]);
    begin();
    // copies, with Ctrl held
    let anchor = hit;
    if (e.ctrlKey || e.metaKey) {
      const copies = [...sel].map((n) => ({ ...n }));
      M.notes.push(...copies);
      const map = new Map([...sel].map((n, i) => [n, copies[i]]));
      sel = new Set(copies);
      anchor = map.get(hit);
    }
    drag = { kind: nearEnd(anchor, p) ? 'resize' : 'move', anchor, start: p, orig: [...sel].map((n) => [n, n.on, n.off, n.midi]), lastMidi: anchor.midi };
    preview(anchor.midi);
    draw(); syncBar();
  }
  let lastEmpty = null;
  function onMove(e) {
    if (!M) return;
    const p = pos(e);
    if (!drag) {
      // the pointer shows what a drag would do
      const where = region(p);
      const hk = where === 'keys' ? midiAtP(p) : null;
      if (hk !== hoverKey) { hoverKey = hk; draw(); }
      const hit = where === 'notes' ? noteAt(p) : null;
      cv.style.cursor = where === 'time' ? (PV() ? 'row-resize' : 'col-resize') : hit ? (nearEnd(hit, p) ? (PV() ? 'ns-resize' : 'ew-resize') : 'grab') : tool === 'draw' && where === 'notes' ? 'crosshair' : 'default';
      return;
    }
    if (drag.kind === 'seek') { playhead = seekTick(p); syncBar(); draw(); return; }
    if (drag.kind === 'pan') {
      if (PV()) view.scrollTick = drag.st + ((p.y - drag.start.y) * M.tpq) / view.ppq;
      else { view.scrollTick = drag.st - ((p.x - drag.start.x) * M.tpq) / view.ppq; view.scrollY = drag.sy - (p.y - drag.start.y); }
      clampScroll(); draw();
      return;
    }
    if (drag.kind === 'band') {
      drag.x1 = p.x; drag.y1 = p.y;
      const xa = Math.min(drag.x0, p.x), xb = Math.max(drag.x0, p.x), ya = Math.min(drag.y0, p.y), yb = Math.max(drag.y0, p.y);
      sel = new Set(drag.base);
      for (const n of M.notes) {
        if (hid.has(n.hand) || (ghosts() && isFound(n.hand))) continue;
        const b = noteBox(n);
        if (b.x <= xb && b.x + b.w >= xa && b.y <= yb && b.y + b.h >= ya) sel.add(n);
      }
      draw(); syncBar();
      return;
    }
    drag.lastP = p;
    const dx = tickAtP(p) - tickAtP(drag.start);
    const [, aOn, aOff] = drag.orig.find((o) => o[0] === drag.anchor);
    if (drag.kind === 'move') {
      const newOn = Math.max(0, snapDiv ? snap(aOn + dx) : Math.round(aOn + dx));
      let dt = newOn - aOn;
      dt = Math.max(dt, -Math.min(...drag.orig.map((o) => o[1]))); // (nothing before the start)
      const dm = midiAtP(p) - midiAtP(drag.start);
      const lo = Math.min(...drag.orig.map((o) => o[3])), hi = Math.max(...drag.orig.map((o) => o[3]));
      const dmc = Math.max(LO - lo, Math.min(HI - hi, dm));
      for (const [n, on, off, midi] of drag.orig) { n.on = on + dt; n.off = off + dt; n.midi = midi + dmc; }
      if (drag.anchor.midi !== drag.lastMidi) { drag.lastMidi = drag.anchor.midi; preview(drag.anchor.midi); }
    } else {
      const minLen = snapDiv ? Math.min(snapTicks(), M.tpq / 4) : M.tpq / 16;
      const newOff = Math.max(aOn + minLen, snapDiv ? snap(aOff + dx) : Math.round(aOff + dx));
      const d = newOff - aOff;
      for (const [n, on, off] of drag.orig) n.off = Math.max(on + minLen, off + d);
    }
    draw();
  }
  // (the drag goes on from where the notes are now, from the pointer where it is)
  function rebaseDrag() {
    drag.orig = drag.orig.map(([n]) => [n, n.on, n.off, n.midi]);
    drag.start = drag.lastP || drag.start;
    drag.lastMidi = drag.anchor.midi;
  }
  // the arrow keys while dragging notes: a step (or a key) at a time, the mouse still down
  function nudgeDrag(dt, dm) {
    const list = drag.orig.map((o) => o[0]);
    if (list.some((n) => n.on + dt < 0 || n.midi + dm < LO || n.midi + dm > HI)) return;
    for (const n of list) { n.on += dt; n.off += dt; n.midi += dm; }
    rebaseDrag();
    if (dm) preview(drag.anchor.midi);
    draw();
  }
  function onUp() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.kind === 'move' || d.kind === 'resize') commit();
    if (d.kind === 'band') draw();
    if (d.kind === 'pan') cv.style.cursor = 'default';
    syncBar();
  }
  function onWheel(e) {
    if (!M) return;
    e.preventDefault();
    const p = pos(e);
    if (PV()) {
      if (e.ctrlKey || e.metaKey) {
        // zoom in or out on time, around the pointer
        const y = Math.min(p.y, hitY());
        const at = tickAtY(y);
        view.ppq = Math.max(12, Math.min(600, view.ppq * Math.exp(-e.deltaY * 0.0015)));
        view.scrollTick = at - ((hitY() - y) * M.tpq) / view.ppq;
      } else view.scrollTick -= (e.deltaY * M.tpq) / view.ppq; // (down the page is earlier in the song)
    } else if (e.ctrlKey || e.metaKey) {
      const x = Math.max(KEYW, p.x);
      const at = tickAt(x);
      view.ppq = Math.max(12, Math.min(600, view.ppq * Math.exp(-e.deltaY * 0.0015)));
      view.scrollTick = at - ((x - KEYW) * M.tpq) / view.ppq;
    } else if (e.altKey) {
      const mid = midiAt(p.y);
      view.row = Math.max(7, Math.min(40, view.row * Math.exp(-e.deltaY * 0.0015)));
      view.scrollY = (HI - mid) * view.row - (p.y - top0());
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      view.scrollTick += (((e.shiftKey ? e.deltaY : e.deltaX) || 0) * M.tpq) / view.ppq;
    } else view.scrollY += e.deltaY;
    clampScroll();
    draw();
  }

  // ---------------------------------------------------------------- the whole song along the bottom: where you are in it
  let ov, og;
  // (the song's length: its notes, or the recordings if they run longer)
  function totalTicks() {
    let end = songEnd();
    for (const k of loaded()) end = Math.max(end, secToTick(tracks[k].data.length / tracks[k].rate - audioOffset));
    return Math.max(end, M.tpq * 16);
  }
  function viewTicks() {
    if (PV()) return [tickAtY(hitY()), tickAtY(0)];
    return [tickAt(KEYW), tickAt(canvasW())];
  }
  function paintOverview() {
    if (!ov || !M) return;
    const r = ov.getBoundingClientRect();
    const d = window.devicePixelRatio || 1;
    if (ov.width !== Math.round(r.width * d) || ov.height !== Math.round(r.height * d)) { ov.width = Math.round(r.width * d); ov.height = Math.round(r.height * d); }
    const W = r.width, H = r.height;
    og.setTransform(d, 0, 0, d, 0, 0);
    og.fillStyle = '#101218'; og.fillRect(0, 0, W, H);
    const total = totalTicks();
    const X = (t) => (t / total) * W;
    // the recording, faintly
    const k0 = loaded()[0];
    if (k0) {
      og.fillStyle = CH[k0].color; og.globalAlpha = 0.22;
      for (let x = 0; x < W; x++) {
        const [lo, hi] = peak(tracks[k0], (x / W) * total, ((x + 1) / W) * total);
        const h = Math.max(hi, -lo) * (H - 4);
        if (h > 0.5) og.fillRect(x, (H - h) / 2, 1, h);
      }
      og.globalAlpha = 1;
    }
    // the notes, by pitch
    const ms = M.notes.map((n) => n.midi);
    const lo = Math.min(LO + 12, ...ms) - 2, hi = Math.max(HI - 24, ...ms) + 2;
    const Y = (m) => H - 3 - ((m - lo) / (hi - lo)) * (H - 6);
    for (const n of M.notes) { if (hid.has(n.hand)) continue; og.fillStyle = colorOf(n.hand); og.fillRect(X(n.on), Y(n.midi) - 1, Math.max(1, X(n.off) - X(n.on)), 2); }
    // the playhead, and the red box: what's on screen
    og.fillStyle = '#ff5468'; og.fillRect(Math.round(X(playhead)), 0, 1, H);
    const [a, b] = viewTicks();
    const y0 = 1, y1 = H - 1;
    og.strokeStyle = '#ff3b4f'; og.lineWidth = 2;
    og.fillStyle = 'rgba(255,59,79,0.10)';
    og.fillRect(X(a), y0, Math.max(3, X(b) - X(a)), y1 - y0);
    og.strokeRect(X(a), y0, Math.max(3, X(b) - X(a)), y1 - y0);
  }
  // click or drag on it: the view goes there (centred on the pointer)
  function overviewAt(e) {
    const r = ov.getBoundingClientRect();
    const total = totalTicks();
    const t = ((e.clientX - r.left) / r.width) * total;
    const [a, b] = viewTicks();
    view.scrollTick = t - (b - a) / 2;
    clampScroll();
    draw();
  }
  function wireOverview() {
    ov = $('neOverview');
    og = ov.getContext('2d');
    let down = false;
    ov.addEventListener('pointerdown', (e) => { down = true; ov.setPointerCapture(e.pointerId); overviewAt(e); });
    ov.addEventListener('pointermove', (e) => { if (down) overviewAt(e); });
    ov.addEventListener('pointerup', () => { down = false; cv.focus(); });
    ov.addEventListener('wheel', (e) => { e.preventDefault(); view.scrollTick += (e.deltaY * M.tpq) / view.ppq; clampScroll(); draw(); }, { passive: false });
  }

  // ---------------------------------------------------------------- the beat: tapped, or found in the recording
  // Beats (times in the recording, seconds) become the song's tempo: bar 1 starts on the first beat (so "Music
  // starts at" moves there), a tempo change wherever the beat speeds up or slows down, and the notes stay where
  // they sound against the recording.
  function fitToBeats(beats, how) {
    beats = beats.filter((b, i) => i === 0 || b - beats[i - 1] > 0.15).sort((a, b) => a - b);
    if (beats.length < 4) { P.app.showToast('That needs at least 4 beats.', 3000); return false; }
    begin();
    // where each note sounds in the recording now
    const recOn = M.notes.map((n) => [tickToSec(n.on) + audioOffset, tickToSec(n.off) + audioOffset]);
    const lyr = M.lyrics.map((l) => tickToSec(l.tick) + audioOffset);
    const ped = M.pedal.map((e) => tickToSec(e.tick) + audioOffset);
    // The tempo sections: a beat wobbles, and the guesses through a quiet passage drift, so the beat length is
    // smoothed first (the middle of the 9 around each beat), and a new tempo starts only where it moves by more
    // than 4% and stays moved for 8 beats. Each section's tempo is its exact average, so its first and last beats
    // land on the recording's; sections within 1.5% of each other are joined.
    const d = beats.slice(1).map((x, i) => x - beats[i]);
    const med = (a) => { const t = [...a].sort((x, y) => x - y); return t[t.length >> 1]; };
    const sm = d.map((_, i) => med(d.slice(Math.max(0, i - 4), i + 5)));
    let bounds = [0];
    let ref = med(sm.slice(0, 8));
    for (let i = 1; i < sm.length; i++) {
      if (Math.abs(sm[i] - ref) / ref <= 0.04) continue;
      const ahead = sm.slice(i, i + 8);
      if (ahead.length >= 8 && ahead.every((v) => Math.abs(v - ref) / ref > 0.04)) { bounds.push(i); ref = med(ahead); i += 7; }
    }
    bounds.push(beats.length - 1);
    const len = (s0, e0) => (beats[e0] - beats[s0]) / (e0 - s0);
    for (let k = 1; k < bounds.length - 1; ) {
      const a0 = len(bounds[k - 1], bounds[k]), b0 = len(bounds[k], bounds[k + 1]);
      if (Math.abs(a0 - b0) / a0 < 0.015) bounds.splice(k, 1); else k++;
    }
    M.tempos = bounds.slice(0, -1).map((s0, k) => ({ tick: s0 * M.tpq, uspq: Math.round(len(s0, bounds[k + 1]) * 1e6) }));
    segCache = null;
    audioOffset = beats[0];
    // the notes back where they sound (on the new grid)
    const tk = (sec) => Math.max(0, Math.round(secToTick(sec - audioOffset)));
    M.notes.forEach((n, i) => { n.on = tk(recOn[i][0]); n.off = Math.max(n.on + 1, tk(recOn[i][1])); });
    M.lyrics.forEach((l, i) => { l.tick = tk(lyr[i]); });
    M.pedal.forEach((e, i) => { e.tick = tk(ped[i]); });
    commit();
    syncRef();
    saveRefOffset();
    const bpms = M.tempos.map((t) => 6e7 / t.uspq);
    const avg = Math.round((60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]));
    P.app.showToast(`${how}: <b>${avg} BPM</b>${M.tempos.length > 1 ? ` on average, in ${M.tempos.length} tempos from ${Math.round(Math.min(...bpms))} to ${Math.round(Math.max(...bpms))} (see <b>Tempos</b>)` : ''}. Bar 1 starts on the first beat; the notes stay where they sound. Ctrl+Z puts it back.`, 8000);
    return true;
  }

  // ---------------------------------------------------------------- finding the notes in a recording (Basic Pitch)
  // Spotify's Basic Pitch (lib/basic-pitch, Apache-2.0) listens to the Song or the Voice and guesses its notes.
  // They go into "Found" parts: suggestions, drawn outlined, that don't play in practice or go in exports
  // until you keep them. The slow part (the model) runs once per recording; the slider that asks for more or
  // fewer notes only redoes the quick part, from what the model heard.
  const isFound = (h) => typeof h === 'string' && h[0] === 'F';
  const FOUND_COLOR = { m: '#c08cff', c: '#ff7ac8', a: '#c08cff', v: '#5fd1a5', p: '#7fb5ff', b: '#ffb547', g: '#ff9a4d', o: '#c08cff', x: '#c08cff' };
  const foundId = (kind, k) => 'F' + kind + '-' + k; // kind: m melody, c chords, a all
  const realNotes = () => M.notes.filter((n) => !isFound(n.hand));
  const heard = { song: null, voice: null }; // what the model heard, per recording: { data, F, O, C }
  const fopt = (() => {
    const d = { src: 'song', split: true, snap: true, more: 0.5, ghost: true, heat: false };
    try { Object.assign(d, JSON.parse(localStorage.getItem('karambit.neFind') || '{}')); } catch (e) { /* the defaults */ }
    return d;
  })();
  const saveFopt = () => localStorage.setItem('karambit.neFind', JSON.stringify(fopt));
  let finding = null; // { k, pct, cancel } while the model runs
  function addScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error("couldn't load " + src));
      document.head.appendChild(s);
    });
  }
  function readBytes(url, type) {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest(); // (works from file:// in the app as well as over http)
      x.open('GET', url);
      x.responseType = type;
      x.onload = () => (x.status === 200 || (x.status === 0 && x.response) ? res(x.response) : rej(new Error('status ' + x.status)));
      x.onerror = () => rej(new Error("couldn't read " + url));
      x.send();
    });
  }
  let bpModel = null;
  async function basicPitch() {
    if (!window.tf) await addScript('lib/basic-pitch/tf.min.js');
    if (!window.BasicPitchLib) await addScript('lib/basic-pitch/basic-pitch.js');
    if (!bpModel) {
      const [json, weights] = await Promise.all([readBytes('lib/basic-pitch/model.json', 'json'), readBytes('lib/basic-pitch/group1-shard1of1.bin', 'arraybuffer')]);
      bpModel = window.tf.loadGraphModel(window.tf.io.fromMemory({ modelTopology: json.modelTopology, weightSpecs: json.weightsManifest[0].weights, weightData: weights, format: json.format, generatedBy: json.generatedBy, convertedBy: json.convertedBy, signature: json.signature, userDefinedMetadata: json.userDefinedMetadata }));
      await bpModel;
    }
    return new window.BasicPitchLib.BasicPitch(bpModel);
  }
  // (the model wants one channel at 22050 Hz)
  async function at22k(t) {
    const len = Math.ceil((t.data.length * 22050) / t.rate);
    const ctx = new OfflineAudioContext(1, len, 22050);
    const b = ctx.createBuffer(1, t.data.length, t.rate);
    b.copyToChannel(t.data, 0);
    const s = ctx.createBufferSource();
    s.buffer = b; s.connect(ctx.destination); s.start();
    return (await ctx.startRendering()).getChannelData(0);
  }
  async function listen(k) {
    const t = tracks[k];
    if (heard[k] && heard[k].data === t.data) return heard[k];
    const bp = await basicPitch();
    const audio = await at22k(t);
    const F = [], O = [], C = [];
    await bp.evaluateModel(audio, (f, o, c) => { F.push(...f); O.push(...o); C.push(...c); }, (p) => {
      if (!finding || finding.cancel) throw new Error('cancelled');
      finding.pct = p;
      syncFind(true);
      syncCheck(true);
    });
    heard[k] = { data: t.data, F, O, C };
    setHeat(k, F);
    return heard[k];
  }
  // ---- what it heard, as a heat map behind the notes: how strongly each key's pitch sounds, moment by moment
  // (86 a second). A held chord shows as solid bands even where the guessed notes come out in pieces.
  const HFPS = 22050 / 256;
  // (the model's frames aren't evenly spaced in time: it hears the song in 2-second windows of 172 frames, and
  // each window starts about 10 ms earlier than the frames before it add up to, as Basic Pitch's own
  // modelFrameToTime says. Without this the heat map and the check drift about half a second in four minutes)
  const BP_WIN = 172, BP_SHIFT = (256 / 22050) * (BP_WIN - (22050 * 2 - 256) / 256) + 0.0018, BP_WSEC = BP_WIN / HFPS - BP_SHIFT;
  const frameAt = (sec) => { if (sec <= 0) return sec * HFPS; const w = Math.floor(sec / BP_WSEC); return w * BP_WIN + (sec - w * BP_WSEC) * HFPS; };
  const heat = { song: null, voice: null }; // { u8: Uint8Array(n * 88), n, chunks }
  function setHeat(k, F, keep = true) {
    const n = F.length, u8 = new Uint8Array(n * 88);
    for (let f = 0; f < n; f++) for (let i = 0; i < 88; i++) u8[f * 88 + i] = Math.round(Math.min(1, F[f][i]) * 255);
    heat[k] = { u8, n, chunks: null };
    if (keep && source && source.libId) refStore('readwrite', (st) => st.put({ id: source.libId + '|heat-' + k, u8, n })).catch((e) => console.warn(e));
  }
  function forgetHeat(k) {
    heat[k] = null; heard[k] = null;
    if (check && check.k === k) check = null;
    if (source && source.libId) refStore('readwrite', (st) => st.delete(source.libId + '|heat-' + k)).catch(() => {});
  }
  // (drawn from images 4096 moments wide, a row per key, the highest at the top, in the recording's colour)
  const HCH = 4096;
  function heatChunks(k) {
    const h = heat[k];
    if (h.chunks) return h.chunks;
    const [r, gg, b] = CH[k].color.match(/\w\w/g).map((x) => parseInt(x, 16));
    h.chunks = [];
    for (let f0 = 0; f0 < h.n; f0 += HCH) {
      const w = Math.min(HCH, h.n - f0);
      const c = document.createElement('canvas');
      c.width = w; c.height = 88;
      const cx = c.getContext('2d'), img = cx.createImageData(w, 88);
      for (let f = 0; f < w; f++) for (let i = 0; i < 88; i++) {
        const v = h.u8[(f0 + f) * 88 + i] / 255;
        const o = ((87 - i) * w + f) * 4;
        img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b;
        img.data[o + 3] = Math.round(Math.max(0, Math.min(1, (v - 0.06) / 0.55)) * 190);
      }
      cx.putImageData(img, 0, 0);
      h.chunks.push({ c, f0, w });
    }
    return h.chunks;
  }
  // Each stretch of steady tempo maps the recording's moments to the screen in a straight line: one picture each
  function heatRuns(t0, t1, fn) {
    for (const k of ['song', 'voice']) {
      if (!heat[k] || !tracks[k].data || !fopt.heat || muted.has('heat-' + k)) continue;
      const segsL = sg();
      for (let i = 0; i < segsL.length; i++) {
        const a = Math.max(t0, segsL[i].tick), b = Math.min(t1, i + 1 < segsL.length ? segsL[i + 1].tick : t1);
        if (b <= a) continue;
        const fa = frameAt(tickToSec(a) + audioOffset), fb = frameAt(tickToSec(b) + audioOffset);
        for (const ch of heatChunks(k)) {
          const ca = Math.max(fa, ch.f0), cb = Math.min(fb, ch.f0 + ch.w);
          if (cb <= ca) continue;
          // (back from moments to ticks, for this piece)
          const ta = a + ((ca - fa) / (fb - fa)) * (b - a), tb = a + ((cb - fa) / (fb - fa)) * (b - a);
          fn(ch, ca - ch.f0, cb - ca, ta, tb);
        }
      }
    }
  }
  function paintHeatRoll(t0, t1) {
    g.imageSmoothingEnabled = false;
    heatRuns(t0, t1, (ch, sx, sw, ta, tb) => g.drawImage(ch.c, sx, 0, sw, 88, xOf(ta), yOf(HI), xOf(tb) - xOf(ta), 88 * view.row));
    g.imageSmoothingEnabled = true;
  }
  function paintHeatPiano(t0, t1) {
    g.imageSmoothingEnabled = false;
    heatRuns(t0, t1, (ch, sx, sw, ta, tb) => {
      const ya = yOfT(ta), len = ya - yOfT(tb);
      for (let m = LO; m <= HI; m++) {
        const kx = keyX(m);
        g.save();
        g.translate(kx.x, ya);
        g.rotate(-Math.PI / 2);
        g.drawImage(ch.c, sx, HI - m, sw, 1, 0, 0, len, kx.w);
        g.restore();
      }
    });
    g.imageSmoothingEnabled = true;
  }
  // The notes sounding while n does (from a list sorted by start; a binary search, not the whole song)
  function near(list, n) {
    if (list.byStart !== list.length) { list.sort((x, y) => x.a - y.a); list.maxLen = list.reduce((m, x) => Math.max(m, x.b - x.a), 0); list.byStart = list.length; }
    let lo = 0, hi = list.length;
    const from = n.a - list.maxLen;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].a < from) lo = mid + 1; else hi = mid; }
    const out = [];
    for (let i = lo; i < list.length && list[i].a < n.b; i++) if (list[i].b > n.a) out.push(list[i]);
    return out;
  }
  // From what the model heard to notes, in seconds of the recording: more or fewer by the slider, then tidied
  function guessNotes(h, more) {
    const L = window.BasicPitchLib;
    // (tuned on a busy full-mix song against a piano arrangement of it: the middle of the slider finds about
    // 3 notes in 4 of a busy passage; every tidy-up step tried cost more real notes than it saved)
    const onset = 0.6 - 0.35 * more, frame = 0.4 - 0.22 * more;
    const ns = L.noteFramesToTime(L.outputToNotesPoly(h.F, h.O, onset, frame, 5))
      .map((n) => ({ p: n.pitchMidi, a: n.startTimeSeconds, b: n.startTimeSeconds + n.durationSeconds, amp: n.amplitude }))
      .filter((n) => n.p >= LO && n.p <= HI)
      .sort((x, y) => x.a - y.a);
    // Only the clearest overtones go: a much quieter note an octave or two above one that starts with it and
    // lasts through it (a real note doubled an octave up is about as loud). Repeated notes stay apart: the
    // detector only starts a note where it hears a new attack.
    const ghost = 0.85 - 0.45 * more;
    const over = (n, m) => m.a <= n.a + 0.03 && m.b >= n.a + 0.7 * (n.b - n.a) && n.amp <= m.amp * ghost;
    return ns.filter((n) => !near(ns, n).some((m) => m !== n && [12, 19, 24].includes(n.p - m.p) && over(n, m)));
  }
  // The melody: the top line (a note nothing higher sounds over for most of it), one note at a time
  function splitMelody(ns) {
    const mel = [], rest = [];
    for (const n of ns) {
      const d = n.b - n.a;
      const under = near(ns, n).some((m) => m.p > n.p && Math.min(m.b, n.b) - Math.max(m.a, n.a) > 0.5 * d);
      (under ? rest : mel).push(n);
    }
    mel.sort((x, y) => x.a - y.a);
    for (let i = 0; i + 1 < mel.length; i++) if (mel[i].b > mel[i + 1].a) mel[i].b = Math.max(mel[i].a + 0.03, mel[i + 1].a);
    return { mel, rest };
  }
  // Put the guesses into the Found parts of that recording (what was found there before is replaced)
  function placeFound(k) {
    const h = heard[k];
    if (!h) return;
    const ns = guessNotes(h, fopt.more);
    const groups = k === 'voice' ? { m: splitMelody(ns).mel } : fopt.split ? (({ mel, rest }) => ({ m: mel, c: rest }))(splitMelody(ns)) : { a: ns };
    const names = { m: 'Found melody', c: 'Found chords', a: 'Found notes' };
    const grid = fopt.snap && snapDiv !== 0;
    begin();
    const mine = (id) => id.endsWith('-' + k) && isFound(id);
    M.notes = M.notes.filter((n) => !mine(n.hand));
    const keepNames = new Map(M.parts.filter((p) => mine(p.id)).map((p) => [p.id, p.name]));
    M.parts = M.parts.filter((p) => !mine(p.id));
    const counts = {};
    for (const [kind, list] of Object.entries(groups)) {
      const id = foundId(kind, k);
      hid.delete(id); // (fresh notes show, even if the old ones were hidden)
      const sfx = k === 'voice' ? ' (voice)' : '';
      M.parts.push({ id, name: keepNames.get(id) || names[kind] + sfx, program: 0 });
      let c = 0;
      for (const n of list) {
        const s0 = n.a - audioOffset, s1 = n.b - audioOffset;
        if (s0 < -0.05) continue;
        let on = Math.max(0, secToTick(Math.max(0, s0))), off = secToTick(s1);
        if (grid) { on = snap(on); off = Math.max(on + snapTicks(), snap(off)); }
        M.notes.push({ midi: n.p, on: Math.round(on), off: Math.round(Math.max(on + 1, off)), hand: id, vel: Math.round(Math.max(25, Math.min(120, 30 + n.amp * 100))) });
        c++;
      }
      counts[id] = c;
    }
    commit();
    applied[k] = setKey(k);
    return counts;
  }
  // (the settings the Found parts of each recording were made with: changing one only waits for Apply)
  const applied = { song: null, voice: null };
  const setKey = (k) => JSON.stringify([fopt.more, k === 'song' && fopt.split, fopt.snap, snapDiv, fopt.snap ? M.tempos : 0, audioOffset]); // (a new tempo or start moves the grid)
  const isHeard = (k) => !!(heard[k] && heard[k].data === tracks[k].data);
  const pending = (k) => isHeard(k) && applied[k] !== setKey(k);
  async function findNotes() {
    const k = fopt.src;
    if (!tracks[k].data) return;
    if (finding) return;
    if (play.on) stopPlay();
    finding = { k, pct: 0, cancel: false };
    syncFind(true);
    try {
      const quick = isHeard(k);
      await listen(k);
      if (quick) { finding.pct = 1; finding.quick = true; syncFind(); }
      await new Promise((r) => setTimeout(r, 30)); // (so the "working" state shows before the notes are worked out)
      const counts = placeFound(k);
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      P.app.showToast(total ? `Found <b>${total}</b> notes in the ${k}. They're suggestions: listen, fix, then right-click the part to keep it.` : `No clear notes found in the ${k}. Try <b>More notes</b>.`, 6000);
    } catch (e) {
      if (e.message !== 'cancelled') { console.error(e); P.app.showToast("Couldn't find the notes: " + esc(e.message), 7000); }
    } finally {
      finding = null;
      syncFind();
    }
  }
  // Keeping them: the Found part becomes a part like the others, or its notes go into the hands
  function keepFound(id, how) {
    const p = M.parts.find((x) => x.id === id);
    if (!p) return;
    begin();
    const notes = M.notes.filter((n) => n.hand === id);
    if (how === 'part') {
      const used = new Set(M.parts.map((x) => x.id));
      let k = 0;
      while (used.has(P.melodyId(k))) k++;
      const nid = P.melodyId(k);
      for (const n of notes) n.hand = nid;
      p.id = nid; p.name = p.name.replace(/^Found /, '').replace(/^./, (c) => c.toUpperCase());
      if (drawPart === id) drawPart = nid;
    } else {
      for (const n of notes) n.hand = how === 'split' ? (n.midi >= 60 ? 'R' : 'L') : how;
      M.parts = M.parts.filter((x) => x.id !== id);
      if (drawPart === id) drawPart = 'R';
    }
    muted.delete(id);
    commit();
    P.app.showToast(`Kept ${notes.length} note${notes.length === 1 ? '' : 's'}. They're part of the song now. Ctrl+Z puts them back.`, 4000);
  }
  // (kept with the song, apart from its file: id|found in the recordings' store)
  function saveFound(id) {
    const found = { parts: M.parts.filter((p) => isFound(p.id)), notes: M.notes.filter((n) => isFound(n.hand)) };
    return refStore('readwrite', (s) => s.put({ id: id + '|found', found })).catch((e) => console.warn(e)); // (none left is kept too)
  }
  async function loadFound(id, draftBack) {
    for (const k of ['song', 'voice']) {
      try {
        const r = await refStore('readonly', (st) => st.get(id + '|heat-' + k));
        if (r && r.u8 && tracks[k].data) { heat[k] = { u8: r.u8, n: r.n, chunks: null }; draw(); }
      } catch (e) { console.warn(e); }
    }
    if (draftBack) return; // (the draft brought them back already)
    try {
      const r = await refStore('readonly', (s) => s.get(id + '|found'));
      if (!r || !r.found) return;
      // (as last saved: in place of any the song's file has, from Song to parts, which may be older)
      const same = JSON.stringify(M.parts.filter((p) => isFound(p.id))) === JSON.stringify(r.found.parts) && JSON.stringify(M.notes.filter((n) => isFound(n.hand))) === JSON.stringify(r.found.notes);
      if (same) return;
      M.parts = M.parts.filter((p) => !isFound(p.id));
      M.notes = M.notes.filter((n) => !isFound(n.hand));
      M.parts.push(...r.found.parts);
      M.notes.push(...r.found.notes);
      M.notes.sort((a, b) => a.on - b.on || a.midi - b.midi);
      syncBar(); draw();
    } catch (e) { console.warn(e); }
  }
  // ---------------------------------------------------------------- checking the notes against the recording
  // From what the model heard (the same data as the heat map), two things: where the chart lines up best with
  // the recording (the start, a key change, stretches that drift), and how clearly each note is heard there.
  // A note the recording doesn't seem to have isn't always wrong: in a busy mix a real note can be buried.
  const copt = (() => {
    const d = { src: 'song', oct: true, marks: true, what: 'mine' };
    try { Object.assign(d, JSON.parse(localStorage.getItem('karambit.neCheck') || '{}')); } catch (e) { /* the defaults */ }
    return d;
  })();
  const saveCopt = () => localStorage.setItem('karambit.neCheck', JSON.stringify(copt));
  const HEARD = 0.3, FAINT = 0.12; // (how clearly a note sounds, 0 to 1: heard from 0.3, faint from 0.12)
  let check = null; // the last check: { k, best, shift, drift, stats, spots } (stats and spots follow the edits)
  const noteScore = new WeakMap();
  // (the heard data folded into the 12 pitch classes, for "any octave")
  function pcOf(h) {
    if (h.pc) return h.pc;
    const pc = new Uint8Array(h.n * 12);
    for (let f = 0; f < h.n; f++) for (let i = 0; i < 88; i++) { const v = h.u8[f * 88 + i], j = f * 12 + ((i + 9) % 12); if (v > pc[j]) pc[j] = v; }
    return (h.pc = pc);
  }
  // How clearly one pitch sounds from second a to b of the recording: the loudest moment (three frames together)
  function sounds(h, midi, a, b, oct) {
    const f0 = Math.max(0, Math.floor(frameAt(a))), f1 = Math.min(h.n - 1, Math.ceil(frameAt(b)));
    if (f1 < f0 + 2) return 0;
    let best = 0;
    if (oct) {
      const pc = pcOf(h), j = ((midi % 12) + 12) % 12;
      for (let f = f0; f + 2 <= f1; f++) { const v = pc[f * 12 + j] + pc[(f + 1) * 12 + j] + pc[(f + 2) * 12 + j]; if (v > best) best = v; }
    } else {
      const i = midi - 21;
      if (i < 0 || i > 87) return 0;
      for (let f = f0; f + 2 <= f1; f++) { const v = h.u8[f * 88 + i] + h.u8[(f + 1) * 88 + i] + h.u8[(f + 2) * 88 + i]; if (v > best) best = v; }
    }
    return best / 765;
  }
  // The notes to check: your own (not the found ones), the ones on screen, with where they start in seconds
  // (yours, or the detected ones: whichever the popover says; the detected ones only when they're showing)
  const mineOrFound = (what) => M.notes.filter((n) => !hid.has(n.hand) && isFound(n.hand) === (what === 'found'));
  const checkWhat = () => (copt.what === 'found' || !mineOrFound('mine').length) && mineOrFound('found').length ? 'found' : 'mine';
  const checkable = (what = check ? check.what : checkWhat()) => mineOrFound(what).map((n) => { const a = tickToSec(n.on); return { n, a, b: Math.max(a + 0.08, tickToSec(n.off)) }; });
  // (each note from just before it starts to a little into it: where a note is clearest)
  const early = (x, d, shift, h, oct) => sounds(h, x.n.midi + shift, x.a + d - 0.04, x.a + d + Math.min(0.35, Math.max(0.1, x.b - x.a)), oct);
  // Where the chart fits the recording best: the start that makes the most notes heard, near the one set now
  function bestStart(h, xs, around, reach, oct) {
    const step = 1 / HFPS;
    const at = (d) => { let s = 0; for (const x of xs) s += sounds(h, x.n.midi, x.a + d - 0.02, x.a + d + 0.1, oct); return s; };
    let best = around, top = -1;
    for (let d = around - reach; d <= around + reach; d += 2 * step) { const s = at(d); if (s > top) { top = s; best = d; } }
    for (let d = best - 2 * step; d <= best + 2 * step; d += step) { const s = at(d); if (s > top) { top = s; best = d; } }
    return { d: best, score: top, at };
  }
  function rescore() {
    if (!check || !M) return;
    const h = heat[check.k];
    if (!h) { check = null; return; }
    const xs = checkable();
    let good = 0, faint = 0, bad = 0;
    for (const x of xs) {
      const s = early(x, audioOffset, 0, h, copt.oct);
      noteScore.set(x.n, s);
      if (s >= HEARD) good++; else if (s >= FAINT) faint++; else bad++;
    }
    check.stats = { good, faint, bad, total: xs.length };
    // places to check: two bars at a time, where many notes aren't heard
    const bars = barsTo(songEnd() + 1);
    const spots = [];
    for (let i = 0; i < bars.length; i += 2) {
      const a = bars[i].tick, b = i + 2 < bars.length ? bars[i + 2].tick : Infinity;
      const inside = xs.filter((x) => x.n.on >= a && x.n.on < b);
      const miss = inside.filter((x) => noteScore.get(x.n) < FAINT);
      if (miss.length >= 3 && miss.length >= inside.length * 0.4) spots.push({ bar: i + 1, tick: a, miss: miss.length, of: inside.length, notes: miss.map((x) => x.n) });
    }
    check.spots = spots;
  }
  let rescoreTimer = 0;
  const rescoreSoon = () => { if (!check) return; clearTimeout(rescoreTimer); rescoreTimer = setTimeout(() => { rescore(); syncCheck(); draw(); }, 250); };
  async function runCheck() {
    const k = copt.src;
    if (!tracks[k].data || finding) return;
    if (play.on) stopPlay();
    try {
      if (!heat[k]) {
        finding = { k, pct: 0, cancel: false, check: true };
        syncCheck(true); syncFind(true);
        await listen(k);
      }
      finding = { k, pct: 1, cancel: false, check: true, quick: true };
      syncCheck();
      await new Promise((r) => setTimeout(r, 30));
      const h = heat[k];
      const xs = checkable(checkWhat());
      if (xs.length < 4) { P.app.showToast('There are no notes to check yet: draw some, or show the detected ones.', 4000); return; }
      // (a sample of the notes is plenty to line them up)
      const sample = xs.length > 2500 ? xs.filter((_, i) => i % Math.ceil(xs.length / 2500) === 0) : xs;
      const fit = bestStart(h, sample, audioOffset, 4, copt.oct);
      // a key change: the whole chart a few semitones off
      let shift = 0;
      const keyScore = (s) => { let t = 0; for (const x of sample) t += early(x, fit.d, s, h, copt.oct); return t; };
      const k0 = keyScore(0);
      for (let s = copt.oct ? -6 : -12; s <= (copt.oct ? 5 : 12); s++) if (s && keyScore(s) > Math.max(k0 * 1.35, keyScore(shift) * (shift ? 1 : 1.35))) shift = s;
      // stretches that drift: eight bars at a time, each lined up by itself (a little either side of the whole)
      const bars = barsTo(songEnd() + 1);
      const drift = [];
      for (let i = 0; i < bars.length; i += 8) {
        const a = bars[i].tick, b = i + 8 < bars.length ? bars[i + 8].tick : Infinity;
        const part = xs.filter((x) => x.n.on >= a && x.n.on < b);
        if (part.length < 8) continue;
        const loc = bestStart(h, part, fit.d, 0.5, copt.oct);
        const here = loc.at(fit.d);
        const off = loc.d - fit.d;
        if (Math.abs(off) >= 0.06 && loc.score > here * 1.2) drift.push({ bar: i + 1, to: Math.min(bars.length, i + 8), tick: a, off });
      }
      check = { k, what: checkWhat(), best: fit.d, shift, drift };
      rescore();
    } catch (e) {
      if (e.message !== 'cancelled') { console.error(e); P.app.showToast("Couldn't check the notes: " + esc(e.message), 7000); }
    } finally {
      finding = null;
      syncCheck(); syncFind(); draw();
    }
  }
  // Going to a place in the song from the check's lists (and selecting the notes to look at there)
  function goTo(tick, notes) {
    if (play.on) stopPlay();
    playhead = tick;
    view.scrollTick = Math.max(0, tick - (opt.follow ? 0 : M.tpq));
    if (notes && notes.length) {
      sel = new Set(notes);
      if (!PV()) { const mid = notes.reduce((s, n) => s + n.midi, 0) / notes.length; view.scrollY = (HI - mid) * view.row - (canvasH() - top0()) / 2; }
    }
    clampScroll(); syncBar(); draw();
  }
  function useStart(d) {
    begin();
    audioOffset = Math.round(d * 1000) / 1000;
    saveRefOffset();
    commit();
    $('neRefOff').value = audioOffset.toFixed(2);
    if (check) check.best = audioOffset;
    P.app.showToast(`The recording now starts at <b>${audioOffset.toFixed(2)} s</b> before bar 1. Ctrl+Z puts it back.`, 4000);
  }
  // The popover
  function syncCheck(progressOnly) {
    const pop = $('neCheckPop');
    if (!pop || !M) return;
    const any = loaded();
    if (any.length && !tracks[copt.src].data) copt.src = any[0];
    const busy = finding && finding.check;
    $('neCheck').classList.toggle('busy', !!busy);
    $('neCheck').classList.toggle('has', !!check);
    if (pop.hidden) return;
    if (progressOnly && busy && pop.querySelector('.ne-fbar')) { pop.querySelector('.ne-fbar i').style.width = Math.round(finding.pct * 100) + '%'; pop.querySelector('.ne-fpct').textContent = Math.round(finding.pct * 100) + '%'; return; }
    if (!any.length) {
      pop.innerHTML = `<div class="ip-h">Check against the recording</div><p class="ne-tnote">Choose a recording first: <b>Choose…</b> next to Song or Voice. Karambit listens to it and checks each of your notes against what it hears.</p>`;
      return;
    }
    const pct = (x) => (check.stats.total ? Math.round((100 * x) / check.stats.total) : 0);
    const st = check && check.stats;
    let res = '';
    if (check && st) {
      const dd = check.best - audioOffset;
      const s = check.shift;
      res = `<div class="ne-cbar" title="Heard clearly · faint · not heard"><i style="flex:${st.good};background:#4fd08a"></i><i style="flex:${st.faint};background:#ffc94d"></i><i style="flex:${st.bad};background:#ff6b6b"></i></div>
        <p class="ne-cstat"><b>${pct(st.good)}%</b> heard clearly · <b>${pct(st.faint)}%</b> faint · <b>${pct(st.bad)}%</b> not heard <small>(${st.total} notes)</small></p>
        ${Math.abs(dd) >= 0.03 ? `<div class="ne-crow">The notes fit the recording best with <b>Music starts at ${check.best.toFixed(2)} s</b> (now ${audioOffset.toFixed(2)} s). <button data-use>Use it</button></div>` : `<p class="ne-tnote ne-fok">✓ Lined up with the recording.</p>`}
        ${s ? `<p class="ne-tnote ne-fwarn">The notes sound <b>${Math.abs(s)} semitone${Math.abs(s) > 1 ? 's' : ''} ${s > 0 ? 'lower' : 'higher'}</b> than the recording. Is it in another key? (The Key box can move the song.)</p>` : ''}
        ${check.drift.length ? `<div class="ip-h ne-csub">Timing drifts here</div><div class="ne-clist">${check.drift.map((x) => `<button data-go="${x.tick}"><b>Bars ${x.bar}–${x.to}</b> the recording is ${Math.abs(x.off).toFixed(2)} s ${x.off > 0 ? 'later' : 'earlier'}</button>`).join('')}</div><p class="ne-tnote">Usually a tempo a little off there: <b>Tempos</b> can change it.</p>` : ''}
        ${check.spots.length ? `<div class="ip-h ne-csub">Places to check <small>${check.spots.length}</small></div><div class="ne-clist">${check.spots.map((x, i) => `<button data-spot="${i}"><b>Bar ${x.bar}</b> ${x.miss} of ${x.of} notes not heard</button>`).join('')}</div>` : st.total ? `<p class="ne-tnote ne-fok">✓ No places with many notes it can't hear.</p>` : ''}`;
    }
    pop.innerHTML = `<div class="ip-h">Check against the recording</div>
      <div class="ne-opt ne-opt-row"><span><b>Listen to</b></span><span class="ne-seg">${['song', 'voice'].map((k) => `<button data-src="${k}" class="${copt.src === k ? 'on' : ''}" ${tracks[k].data ? '' : 'disabled title="No recording here yet"'} style="--ch:${CH[k].color}"><i class="dot"></i>${CH[k].label}</button>`).join('')}</span></div>
      <div class="ne-opt ne-opt-row"><span><b>Check</b></span><span class="ne-seg">${[['mine', 'Your notes'], ['found', 'Detected notes']].map(([w, label]) => { const c = mineOrFound(w).length; return `<button data-what="${w}" class="${checkWhat() === w ? 'on' : ''}" ${c ? '' : `disabled title="${w === 'mine' ? 'No notes of your own yet' : 'No detected notes showing'}"`}>${label} <small>${c}</small></button>`; }).join('')}</span></div>
      <label class="ne-opt"><input type="checkbox" data-o="oct" ${copt.oct ? 'checked' : ''}> <span><b>Any octave counts</b><br><small>Arrangements often move a part up or down an octave: a note counts as heard if the recording has it in any octave</small></span></label>
      <label class="ne-opt"><input type="checkbox" data-o="marks" ${copt.marks ? 'checked' : ''}> <span><b>Mark the doubtful notes</b><br><small>Red: not heard in the recording. Yellow: faint</small></span></label>
      ${busy ? (finding.quick ? `<div class="ne-fprog"><span class="ne-fwork">Checking…</span></div>` : `<div class="ne-fprog"><span class="ne-fbar"><i style="width:${Math.round(finding.pct * 100)}%"></i></span><span class="ne-fpct">${Math.round(finding.pct * 100)}%</span><button data-cancel>Cancel</button></div>`)
        : !mineOrFound('mine').length && !mineOrFound('found').length ? `<p class="ne-tnote ne-fwarn">No notes to check yet: draw some, or show the detected ones.</p>`
        : `<button class="ne-fgo" data-run>${check && check.what === checkWhat() && check && check.k === copt.src ? 'Check again' : heat[copt.src] ? `Check the notes against the ${copt.src}` : `Listen to the ${copt.src} and check`}</button>`}
      ${res}
      <p class="ne-tnote">Not heard isn't always wrong: in a busy mix a real note can be buried. The separated vocals (Song to parts) check more clearly than the full song.</p>`;
  }
  function wireCheck() {
    const pop = $('neCheckPop');
    const show = (on) => { pop.hidden = !on; $('neCheck').setAttribute('aria-expanded', on); if (on) syncCheck(); };
    $('neCheck').onclick = (e) => { e.stopPropagation(); show(pop.hidden); };
    document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('.ne-checkwrap')) show(false); });
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.src) { copt.src = b.dataset.src; saveCopt(); syncCheck(); }
      else if (b.dataset.what) { copt.what = b.dataset.what; saveCopt(); syncCheck(); }
      else if (b.dataset.run != null) runCheck();
      else if (b.dataset.cancel != null && finding) finding.cancel = true;
      else if (b.dataset.use != null && check) { useStart(check.best); syncCheck(); }
      else if (b.dataset.go != null) goTo(+b.dataset.go);
      else if (b.dataset.spot != null && check) { const x = check.spots[+b.dataset.spot]; if (x) goTo(x.tick, x.notes); }
    });
    pop.addEventListener('change', (e) => {
      const o = e.target.dataset.o;
      if (!o) return;
      copt[o] = e.target.checked; saveCopt();
      if (o === 'oct' && check) { check = null; P.app.showToast('Check again to use the new setting.', 2500); }
      syncCheck(); draw();
    });
  }

  // Where to read about the bigger, separate models (installed by the user, not shipped with the app)
  const FIND_GUIDE = `<p class="ne-fguide">Busy song? Free models made for voice, piano and bass find a lot more.
    <a href="https://github.com/NuisanceCS/Karambit-Music/blob/main/docs/better-note-detection.md" target="_blank" rel="noopener">How to set them up ↗</a></p>`;
  // The popover: which recording, how many notes, the grid
  function syncFind(progressOnly) {
    const pop = $('neFindPop');
    if (!pop || !M) return;
    const any = loaded();
    if (any.length && !tracks[fopt.src].data) fopt.src = any[0];
    $('neFind').classList.toggle('busy', !!finding && !finding.check);
    $('neFind').innerHTML = finding && !finding.check ? `✦ Finding… ${Math.round(finding.pct * 100)}%` : '✦ Find notes';
    if (pop.hidden) return;
    if (progressOnly && pop.querySelector('.ne-fbar')) { pop.querySelector('.ne-fbar i').style.width = Math.round(finding.pct * 100) + '%'; pop.querySelector('.ne-fpct').textContent = Math.round(finding.pct * 100) + '%'; return; }
    if (!any.length) {
      pop.innerHTML = `<div class="ip-h">Find the notes</div><p class="ne-tnote">Choose a recording first: <b>Choose…</b> next to Song or Voice (or drop an MP3 on the editor). Karambit listens to it and guesses its notes.</p>${FIND_GUIDE}`;
      return;
    }
    const h = heard[fopt.src] && heard[fopt.src].data === tracks[fopt.src].data;
    const counts = M.parts.filter((p) => isFound(p.id) && p.id.endsWith('-' + fopt.src)).map((p) => `${esc(p.name)} <b>${M.notes.filter((n) => n.hand === p.id).length}</b>`).join(' · ');
    pop.innerHTML = `<div class="ip-h">Find the notes</div>
      <div class="ne-opt ne-opt-row"><span><b>Listen to</b></span><span class="ne-seg">${['song', 'voice'].map((k) => `<button data-src="${k}" class="${fopt.src === k ? 'on' : ''}" ${tracks[k].data ? '' : 'disabled title="No recording here yet"'} style="--ch:${CH[k].color}"><i class="dot"></i>${CH[k].label}</button>`).join('')}</span></div>
      ${fopt.src === 'song' ? `<label class="ne-opt"><input type="checkbox" data-o="split" ${fopt.split ? 'checked' : ''}> <span><b>Split into melody and chords</b><br><small>The top line becomes Found melody, the rest Found chords</small></span></label>` : `<p class="ne-tnote">From the voice, only the melody is kept.</p>`}
      <label class="ne-opt"><input type="checkbox" data-o="snap" ${fopt.snap ? 'checked' : ''}> <span><b>Line them up with the grid</b><br><small>${snapDiv === 0 ? 'The grid (Snap) is off: they stay where they sound' : 'To the Snap setting. Run Find the beat first if the bars don\u2019t follow the music'}</small></span></label>
      <label class="ne-opt"><input type="checkbox" data-o="ghost" ${fopt.ghost ? 'checked' : ''}> <span><b>Ghost notes: draw over them</b><br><small>Clicks pass through them to your own notes. <b>Alt+click</b> a ghost to copy it into the part you're drawing in</small></span></label>
      <label class="ne-opt"><input type="checkbox" data-o="heat" ${fopt.heat ? 'checked' : ''}> <span><b>Show what it heard</b><br><small>A glow behind the notes, brighter where a pitch sounds louder: held chords show as solid bands</small></span></label>
      <div class="ne-fmore"><span>Fewer notes</span><input type="range" min="0" max="1" step="0.05" value="${fopt.more}" data-more ${finding ? 'disabled' : ''} title="How many notes to keep: the surer guesses only, or more of the doubtful ones too"><span>More notes</span></div>
      ${finding ? (finding.quick ? `<div class="ne-fprog"><span class="ne-fwork">Working out the notes…</span></div>` : `<div class="ne-fprog"><span class="ne-fbar"><i style="width:${Math.round(finding.pct * 100)}%"></i></span><span class="ne-fpct">${Math.round(finding.pct * 100)}%</span><button data-cancel>Cancel</button></div>`)
        : !h ? `<button class="ne-fgo" data-go>Find the notes in the ${fopt.src}</button>`
        : pending(fopt.src) ? `<button class="ne-fgo" data-go>Apply the changes</button><p class="ne-tnote ne-fwarn">Applying replaces the notes in this recording's Found parts, edits included.</p>`
        : `<p class="ne-tnote ne-fok">✓ The Found parts follow these settings. Change one, then Apply.</p>`}
      <p class="ne-tnote ne-fcounts">${counts}</p>
      <p class="ne-tnote">Found notes are suggestions: outlined, and left out of practice and exports. Right-click a Found part to keep it, or select notes and click a part to move them there.</p>${FIND_GUIDE}`;
  }
  function wireFind() {
    const pop = $('neFindPop');
    const show = (on) => { pop.hidden = !on; $('neFind').setAttribute('aria-expanded', on); if (on) syncFind(); };
    $('neFind').onclick = (e) => { e.stopPropagation(); show(pop.hidden); };
    document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('.ne-findwrap')) show(false); });
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.src) { fopt.src = b.dataset.src; saveFopt(); syncFind(); }
      else if (b.dataset.go != null) findNotes();
      else if (b.dataset.cancel != null && finding) finding.cancel = true;
    });
    pop.addEventListener('change', (e) => {
      const o = e.target.dataset.o;
      if (o) { fopt[o] = e.target.checked; saveFopt(); syncFind(); if (o === 'ghost' || o === 'heat') { if (o === 'ghost') sel.clear(); draw(); syncBar(); } }
      if (e.target.dataset.more != null) { fopt.more = +e.target.value; saveFopt(); syncFind(); }
    });
  }

  // one part's chip: its name, note count and speaker (found parts also get an eye, in the Detected notes list)
  function partChip(p, counts) {
    return `<span class="ne-part${hid.has(p.id) ? ' hid' : ''}${p.id === drawPart ? ' on' : ''}${isFound(p.id) ? ' found' : ''}" data-id="${p.id}" title="${isFound(p.id) ? `Notes Karambit found in the recording: suggestions, left out of practice and exports. Right-click to keep them${sel.size ? '. With notes selected, click to move them here' : ''}` : `New notes go in ${esc(p.name)}${sel.size ? '. With notes selected, click to move them here' : ''}. Right-click to rename or delete it`}">` + (isFound(p.id) ? '<b class="ne-fmark">✦</b>' : '') +
      `<i class="dot" style="background:${colorOf(p.id)}"></i><span class="ne-pname">${esc(p.name)}</span><small>${counts.get(p.id) || 0}</small>` +
      `${isFound(p.id) ? `<button class="ne-hide" data-hide="${p.id}" title="${hid.has(p.id) ? 'Hidden: click to show it' : 'Click to hide it'}">${EYE(!hid.has(p.id))}</button>` : ''}<button class="ne-mute${muted.has(p.id) ? ' off' : ''}" data-mute="${p.id}" title="${muted.has(p.id) ? 'Silent while playing: click to hear it' : 'Click to silence it while playing'}">${muted.has(p.id) ? '🔇' : '🔊'}</button></span>`;
  }

  // ---------------------------------------------------------------- Detected notes: every found part in one box by Find notes
  const EYE = (on) => on
    ? '<svg viewBox="0 0 24 24"><path d="M12 5C6.5 5 2.7 9.4 1.5 12c1.2 2.6 5 7 10.5 7s9.3-4.4 10.5-7C21.3 9.4 17.5 5 12 5zm0 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M3.3 2 2 3.3l3.4 3.4C3.5 8.1 2.2 10.2 1.5 12c1.2 2.6 5 7 10.5 7 1.9 0 3.6-.5 5-1.3l3.7 3.7 1.3-1.3L3.3 2zM12 16.5A4.5 4.5 0 0 1 7.6 11l1.8 1.8a2.2 2.2 0 0 0 2.8 2.8l1.8 1.8c-.6.1-1.3.1-2 .1zM12 5c5.5 0 9.3 4.4 10.5 7-.6 1.2-1.6 2.7-3 3.9l-3.2-3.2A4.5 4.5 0 0 0 11.3 7.5L8.9 5.1C9.9 5 10.9 5 12 5z" fill="currentColor"/></svg>';
  const foundParts = () => M.parts.filter((p) => isFound(p.id));
  function hideFound(ids, on) {
    for (const id of ids) if (on) hid.add(id); else hid.delete(id);
    for (const n of [...sel]) if (hid.has(n.hand)) sel.delete(n);
    if (hid.has(drawPart)) drawPart = 'R';
    syncBar(); draw();
  }
  function syncDet(counts) {
    const wrap = $('neDetWrap'), pop = $('neDetPop');
    if (!wrap) return;
    const fp = foundParts();
    wrap.hidden = !fp.length;
    if (!fp.length) { pop.hidden = true; return; }
    const allOff = fp.every((p) => hid.has(p.id));
    const shown = fp.filter((p) => !hid.has(p.id)).length;
    wrap.classList.toggle('off', allOff);
    $('neDetEye').innerHTML = EYE(!allOff);
    $('neDetEye').title = allOff ? 'The detected notes are hidden: click to show them' : 'Hide all the detected notes';
    // (the same width whatever is hidden: a hidden part's dot just goes hollow)
    $('neDet').innerHTML = `<span class="dots">${fp.slice(0, 6).map((p) => `<i class="${hid.has(p.id) ? 'hid' : ''}" style="--c:${colorOf(p.id)}"></i>`).join('')}</span>Detected notes <small>${fp.length} part${fp.length > 1 ? 's' : ''}</small> ▾`;
    $('neDet').title = shown < fp.length ? `${shown} of the ${fp.length} detected parts showing. Click to see them, keep some, or hide or delete them` : 'The notes Karambit found in the recording, one part per kind of sound. Click to see them, keep some, or hide or delete them';
    if (pop.hidden) return;
    pop.innerHTML = `<div class="ip-h">Detected notes</div>
      <label class="ne-dvol" title="How loud the detected notes play, next to your own notes"><span>Volume</span><input type="range" data-dvol min="0" max="100" value="${Math.round(mix.found.vol * 100)}" aria-label="Detected notes volume"><b>${Math.round(mix.found.vol * 100)}%</b></label>
      <div class="ne-dlist">${fp.map((p) => partChip(p, counts)).join('')}</div>
      <div class="ne-dfoot"><button data-all>${allOff ? 'Show them all' : 'Hide them all'}</button><button data-wipe class="danger">Delete them all</button></div>
      <p class="ne-tnote">Click one to draw in it, or to move the selected notes there. Right-click one to keep its notes. <b>Alt+click</b> a ghost note to copy it into the part you're drawing in.</p>`;
  }
  function wireDet() {
    const wrap = $('neDetWrap'), pop = $('neDetPop');
    const show = (on) => { pop.hidden = !on; $('neDet').setAttribute('aria-expanded', on); if (on) syncBar(); };
    $('neDet').onclick = (e) => { e.stopPropagation(); show(pop.hidden); };
    $('neDetEye').onclick = () => { const fp = foundParts().map((p) => p.id); hideFound(fp, !fp.every((id) => hid.has(id))); };
    document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('.ne-detwrap, #neMenu')) show(false); });
    pop.addEventListener('input', (e) => {
      if (e.target.dataset.dvol == null) return;
      mix.found.vol = +e.target.value / 100;
      e.target.nextElementSibling.textContent = e.target.value + '%';
      localStorage.setItem('karambit.mix', JSON.stringify(mix));
    });
    pop.onclick = (e) => {
      if (e.target.closest('.ne-dvol')) return;
      const hb = e.target.closest('[data-hide]');
      if (hb) { hideFound([hb.dataset.hide], !hid.has(hb.dataset.hide)); return; }
      if (e.target.closest('[data-all]')) { const fp = foundParts().map((p) => p.id); hideFound(fp, !fp.every((id) => hid.has(id))); return; }
      if (e.target.closest('[data-wipe]')) {
        const fp = new Set(foundParts().map((p) => p.id));
        const c = M.notes.filter((n) => fp.has(n.hand)).length;
        begin();
        M.notes = M.notes.filter((n) => !fp.has(n.hand)); M.parts = M.parts.filter((p) => !fp.has(p.id));
        for (const id of fp) { muted.delete(id); hid.delete(id); }
        if (fp.has(drawPart)) drawPart = 'R';
        sel.clear();
        commit();
        show(false);
        P.app.showToast(`Deleted the ${c} detected note${c === 1 ? '' : 's'}. Ctrl+Z brings them back.`, 4000);
        return;
      }
      const ch = e.target.closest('.ne-part');
      if (ch && hid.has(ch.dataset.id) && !e.target.closest('[data-mute]')) hid.delete(ch.dataset.id); // (drawing in a hidden part shows it)
      $('neParts').onclick(e);
    };
    pop.oncontextmenu = (e) => $('neParts').oncontextmenu(e);
    pop.ondblclick = (e) => $('neParts').ondblclick(e);
  }

  // ---------------------------------------------------------------- the tempo sections: each part of the song with its own speed
  // With a recording, changing one keeps everything where it sounds in the recording (the sections after it
  // start at the same moment of the recording as before); without one, the notes keep their beats and the
  // song plays faster or slower from there.
  let tSel = -1; // the section picked in the list (highlighted over the bar numbers)
  const anchored = () => loaded().length > 0;
  function sections() {
    const ts = M.tempos.length ? M.tempos : [{ tick: 0, uspq: 500000 }];
    const end = Math.max(totalTicks(), ts[ts.length - 1].tick + M.tpq);
    return ts.map((t, i) => ({ i, a: t.tick, b: i + 1 < ts.length ? ts[i + 1].tick : end, bpm: 6e7 / t.uspq }));
  }
  const sectionAt = (tick) => { let k = 0; M.tempos.forEach((t, i) => { if (t.tick <= tick + 1e-6) k = i; }); return k; };
  // (everything's place in the recording, kept through a change of tempo)
  function keepSound(change) {
    const at = anchored();
    const notes = M.notes.map((n) => [tickToSec(n.on), tickToSec(n.off)]);
    const lyr = M.lyrics.map((l) => tickToSec(l.tick)), ped = M.pedal.map((e) => tickToSec(e.tick));
    const tSec = M.tempos.map((t) => tickToSec(t.tick));
    begin();
    if (!M.tempos.length) M.tempos.push({ tick: 0, uspq: 500000 });
    change(tSec);
    segCache = null;
    if (at) {
      const tk = (sec) => Math.max(0, Math.round(secToTick(sec)));
      M.notes.forEach((n, i) => { n.on = tk(notes[i][0]); n.off = Math.max(n.on + 1, tk(notes[i][1])); });
      M.lyrics.forEach((l, i) => { l.tick = tk(lyr[i]); });
      M.pedal.forEach((e, i) => { e.tick = tk(ped[i]); });
    }
    commit();
    syncTempos();
  }
  function setSectionBpm(i, bpm) {
    bpm = Math.max(20, Math.min(400, bpm));
    keepSound((tSec) => {
      M.tempos[i].uspq = Math.round(6e7 / bpm);
      // (the sections after it start where they did in the recording)
      if (anchored()) for (let j = i + 1; j < M.tempos.length; j++) M.tempos[j].tick = Math.round(M.tempos[j - 1].tick + ((tSec[j] - tSec[j - 1]) * 1e6 * M.tpq) / M.tempos[j - 1].uspq);
    });
  }
  // Join a section to the one before it: one tempo, the average across both (so what comes after stays put)
  function joinSection(i) {
    if (i < 1) return;
    keepSound((tSec) => {
      const a = M.tempos[i - 1];
      const endTick = i + 1 < M.tempos.length ? M.tempos[i + 1].tick : null;
      if (endTick != null) a.uspq = Math.round(((tSec[i + 1] - tSec[i - 1]) * 1e6 * M.tpq) / (endTick - a.tick));
      else {
        const e = Math.max(songEnd(), M.tempos[i].tick + M.tpq), es = tickToSec(e);
        a.uspq = Math.round(((es - tSec[i - 1]) * 1e6 * M.tpq) / (e - a.tick));
      }
      M.tempos.splice(i, 1);
    });
    if (tSel >= i) tSel = i - 1;
  }
  function oneTempo() { while (M.tempos.length > 1) joinSection(M.tempos.length - 1); }
  // A new tempo from the bar the playhead is in (the same speed to start with)
  function splitAtPlayhead() {
    const bar = barsTo(playhead).filter((b) => b.tick <= playhead + 1e-6).pop();
    const at = bar ? bar.tick : 0;
    if (M.tempos.some((t) => Math.abs(t.tick - at) < 1)) { P.app.showToast('A tempo already starts at that bar.', 2500); return; }
    begin();
    const k = sectionAt(at);
    M.tempos.splice(k + 1, 0, { tick: at, uspq: M.tempos[k] ? M.tempos[k].uspq : 500000 });
    commit();
    tSel = k + 1;
    syncTempos();
  }
  const barOf = (tick) => barsTo(tick).filter((b) => b.tick <= tick + 1e-6).length;
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  function syncTempos() {
    if (!M) return;
    const secs = sections();
    const bpms = secs.map((x) => Math.round(x.bpm));
    const lo = Math.min(...bpms), hi = Math.max(...bpms);
    $('neTempos').innerHTML = secs.length > 1 ? `${secs.length} tempos <b>${lo === hi ? lo : lo + '–' + hi}</b> ▾` : 'One tempo ▾';
    if ($('neTempoPop').hidden) return;
    const now = sectionAt(playhead);
    $('neTempoPop').innerHTML = `<div class="ip-h">Tempos</div>` +
      secs.map((x) => `<div class="ne-tsec${x.i === tSel ? ' on' : ''}${x.i === now ? ' now' : ''}" data-i="${x.i}" title="Go to this part of the song">
        <span class="ne-tsec-where">Bars ${barOf(x.a)}–${Math.max(barOf(x.a), barOf(x.b - 1))}<small>${clock(tickToSec(x.a))}–${clock(tickToSec(x.b))}</small></span>
        <label class="ne-field"><input type="number" min="20" max="400" step="1" value="${Math.round(x.bpm * 10) / 10}" data-bpm="${x.i}" aria-label="BPM"> BPM</label>
        ${x.i > 0 ? `<button data-join="${x.i}" title="Make this and the part before it one tempo (their average)">Join ↑</button>` : '<span></span>'}
        <span></span></div>`).join('') +
      `<div class="ne-tfoot"><button data-split title="Start a new tempo at the bar the playhead is in">+ New tempo at bar ${barOf(playhead)}</button>` +
      (secs.length > 1 ? `<button data-one title="Join every part into one steady tempo (the song's average)">Make it one tempo</button>` : '') + `</div>` +
      `<p class="ne-tnote">${anchored() ? 'With a recording, changing a tempo keeps the notes where they sound in it: the bars move instead.' : 'Changing a tempo keeps the notes on their beats: that part plays faster or slower.'} Ctrl+Z undoes it.</p>`;
  }
  function wireTempos() {
    const pop = $('neTempoPop');
    const show = (on) => { pop.hidden = !on; $('neTempos').setAttribute('aria-expanded', on); if (on) syncTempos(); else { tSel = -1; draw(); } };
    $('neTempos').onclick = (e) => { e.stopPropagation(); show(pop.hidden); };
    document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('.ne-tmwrap')) show(false); });
    pop.addEventListener('change', (e) => { const i = e.target.dataset.bpm; if (i != null) setSectionBpm(+i, +e.target.value || 120); });
    pop.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.bpm != null) e.target.blur(); });
    pop.addEventListener('click', (e) => {
      if (e.target.closest('[data-join]')) { joinSection(+e.target.closest('[data-join]').dataset.join); return; }
      if (e.target.closest('[data-split]')) { splitAtPlayhead(); return; }
      if (e.target.closest('[data-one]')) { oneTempo(); return; }
      if (e.target.closest('input, label')) return;
      const row = e.target.closest('.ne-tsec');
      if (!row) return;
      // go there
      tSel = +row.dataset.i;
      const x = sections()[tSel];
      if (play.on) stopPlay();
      playhead = x.a;
      view.scrollTick = Math.max(0, x.a - (opt.follow ? 0 : M.tpq));
      clampScroll();
      syncBar(); syncTempos(); draw();
    });
  }

  // Finding the beat in the recording: how much new sound starts in each moment (the change in its spectrum),
  // the steady pulse in that, then the best run of beats through the song that keeps close to the pulse while
  // being free to drift with it (D. Ellis, "Beat tracking by dynamic programming", 2007)
  async function findBeat() {
    const k = loaded()[0];
    if (!k) { P.app.showToast('Choose a recording of the song first (Song, under the toolbar): the beat is found in it.', 5000); return; }
    const t = tracks[k];
    P.app.showToast(`Listening for the beat in <b>${esc(t.name)}</b>…`, 20000);
    await new Promise((r) => setTimeout(r, 50));
    try {
      const beats = beatsOf(t.data, t.rate);
      fitToBeats(beats, 'Found the beat');
    } catch (e) {
      console.error(e);
      P.app.showToast("Couldn't find a beat: " + esc(e.message), 6000);
    }
  }
  function beatsOf(data, rate) {
    // (at about 11 kHz: plenty to hear the beat)
    const dec = Math.max(1, Math.round(rate / 11025));
    const sr = rate / dec;
    const n = Math.floor(data.length / dec);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = data[i * dec];
    const N = 512, hop = 128, fps = sr / hop;
    const frames = Math.floor((n - N) / hop);
    if (frames < fps * 6) throw new Error('the recording is too short');
    const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const re = new Float32Array(N), im = new Float32Array(N);
    let prev = new Float32Array(N / 2), cur = new Float32Array(N / 2);
    const onset = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      for (let i = 0; i < N; i++) { re[i] = x[f * hop + i] * win[i]; im[i] = 0; }
      fft(re, im);
      let flux = 0;
      for (let b = 1; b < N / 2; b++) {
        cur[b] = Math.log1p(100 * Math.hypot(re[b], im[b]));
        const d = cur[b] - prev[b];
        if (d > 0) flux += d;
      }
      onset[f] = flux;
      [prev, cur] = [cur, prev];
    }
    // less the local average, so only the starts of sounds stand out
    const o = new Float32Array(frames);
    const w = Math.round(fps * 0.5);
    let acc = 0;
    for (let i = 0; i < frames + w; i++) {
      if (i < frames) acc += onset[i];
      if (i - 2 * w - 1 >= 0) acc -= onset[i - 2 * w - 1];
      const c = i - w;
      if (c >= 0 && c < frames) o[c] = Math.max(0, onset[c] - acc / Math.min(2 * w + 1, i + 1));
    }
    let sd = 0;
    for (const v of o) sd += v * v;
    sd = Math.sqrt(sd / frames) || 1;
    for (let i = 0; i < frames; i++) o[i] /= sd;
    // the pulse: the beat length the onsets repeat at most, leaning towards 120 BPM
    let bestLag = 0, best = -Infinity;
    const lagLo = Math.floor((fps * 60) / 200), lagHi = Math.ceil((fps * 60) / 55);
    for (let lag = lagLo; lag <= lagHi; lag++) {
      let s = 0;
      for (let i = lag; i < frames; i++) s += o[i] * o[i - lag];
      const bpm = (60 * fps) / lag;
      const wgt = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
      if (s * wgt > best) { best = s * wgt; bestLag = lag; }
    }
    // The beat length as the song goes: songs speed up and slow down (a slower bridge, say), so the pulse is
    // also measured in 8-second stretches, each a second apart, and the steadiest path through those taken:
    // close to the song's main pulse unless a stretch clearly says otherwise, and changing gradually.
    const span = Math.round(fps * 8), step = Math.round(fps);
    const lags = [];
    for (let lag = lagLo; lag <= lagHi; lag++) lags.push(lag);
    const wins = [];
    for (let c = 0; c < frames; c += step) {
      const a = Math.max(0, c - span / 2), b = Math.min(frames, c + span / 2);
      const sc = lags.map((lag) => { let v = 0; for (let i = a + lag; i < b; i++) v += o[i] * o[i - lag]; return v / Math.max(1, b - a - lag); });
      const top = Math.max(...sc) || 1;
      // (each stretch on its own scale; the main pulse a little favoured, its 2/3 and 3/2 not at all)
      wins.push(sc.map((v, k) => Math.log(Math.max(1e-3, v / top)) - 0.5 * Math.pow(Math.log2(lags[k] / bestLag) / 0.4, 2)));
    }
    // (changing costs: a little for drifting about 3% a second, a set amount for a sudden jump, as when a bridge
    // starts at a new tempo)
    const K = lags.length;
    const cost = (a, b) => Math.min(Math.pow(Math.log2(a / b) / 0.04, 2), 8);
    let acc2 = wins[0].slice();
    const from = [];
    for (let w = 1; w < wins.length; w++) {
      const nx = new Array(K), bk = new Int32Array(K);
      for (let k = 0; k < K; k++) {
        let bv = -Infinity, bj = k;
        for (let j = 0; j < K; j++) {
          const v = acc2[j] - cost(lags[k], lags[j]);
          if (v > bv) { bv = v; bj = j; }
        }
        nx[k] = bv + wins[w][k]; bk[k] = bj;
      }
      from.push(bk); acc2 = nx;
    }
    let kk = acc2.indexOf(Math.max(...acc2));
    const path = new Array(wins.length);
    for (let w = wins.length - 1; w >= 0; w--) { path[w] = lags[kk]; if (w > 0) kk = from[w - 1][kk]; }
    const periodAt = (i) => { const w = i / step, w0 = Math.min(path.length - 1, Math.floor(w)), w1 = Math.min(path.length - 1, w0 + 1), t = w - w0; return path[w0] * (1 - t) + path[w1] * t; };
    const period = bestLag;
    // the best run of beats, each the length the song has there
    const score = new Float32Array(frames), back = new Int32Array(frames).fill(-1);
    const tight = 100;
    for (let i = 0; i < frames; i++) {
      let bs = 0, bi = -1;
      const pl = periodAt(i);
      const a = Math.max(0, i - Math.round(2 * pl)), b = i - Math.round(pl / 2);
      for (let j = a; j <= b; j++) {
        const r = Math.log((i - j) / pl);
        const v = score[j] - tight * r * r;
        if (bi < 0 || v > bs) { bs = v; bi = j; }
      }
      score[i] = o[i] + (bi >= 0 ? Math.max(0, bs) : 0);
      back[i] = bi >= 0 && bs > 0 ? bi : -1;
    }
    // (ending on the best beat in the last stretch)
    let end = frames - 1, top = -Infinity;
    for (let i = Math.max(0, frames - Math.round(period * 2)); i < frames; i++) if (score[i] > top) { top = score[i]; end = i; }
    const out = [];
    for (let i = end; i >= 0; i = back[i]) out.push(i);
    out.reverse();
    // (from the first beat that has music on it)
    let first = 0;
    while (first < out.length - 4 && o[out[first]] < 0.3) first++;
    return out.slice(first).map((f) => (f * hop + N / 2) / sr);
  }
  // an in-place FFT (length a power of two)
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < len / 2; j++) {
          const a = i + j, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  // ---------------------------------------------------------------- keys
  function onKey(e) {
    if (!isOpen() || !M || (P.Theory && P.Theory.isOpen)) return;
    // (the rest of the app's keys, the computer-key piano among them, wait while the editor is open)
    e.stopImmediatePropagation();
    // (Esc closes a menu first)
    const pop = [$('neMenu'), $('neSettings'), $('neTempoPop'), $('neFindPop'), $('neDetPop'), $('neCheckPop')].find((x) => x && !x.hidden);
    if (e.key === 'Escape' && pop) { e.preventDefault(); pop.hidden = true; return; }
    if (e.target.closest && e.target.closest('input, select, textarea, [contenteditable="true"]')) { if (e.key === 'Escape') e.target.blur(); return; }
    const k = e.key, ctrl = e.ctrlKey || e.metaKey;
    const act = (fn) => { e.preventDefault(); fn(); };
    if (k === ' ') return act(() => (play.on ? stopPlay() : startPlay()));
    if (k === 'Escape') return act(() => { if (sel.size) { sel.clear(); draw(); syncBar(); } else close(false, !backToSong); });
    if (k === 'Home') return act(() => { stopPlay(); playhead = 0; view.scrollTick = 0; syncBar(); draw(); });
    if (ctrl && (k === 'z' || k === 'Z')) return act(() => (e.shiftKey ? redo() : undo()));
    if (ctrl && (k === 'y' || k === 'Y')) return act(redo);
    if (ctrl && (k === 's' || k === 'S')) return act(() => save(false));
    if (ctrl && (k === 'a' || k === 'A')) return act(() => { sel = new Set(M.notes.filter((n) => !hid.has(n.hand) && !(ghosts() && isFound(n.hand)))); draw(); syncBar(); });
    if (ctrl && (k === 'c' || k === 'C')) return act(copy);
    if (ctrl && (k === 'x' || k === 'X')) return act(() => { copy(); del(); });
    if (ctrl && (k === 'v' || k === 'V')) return act(paste);
    if (ctrl && (k === 'd' || k === 'D')) return act(duplicate);
    if (k === 'Delete' || k === 'Backspace') return act(del);
    if (!ctrl && (k === 'b' || k === 'B' || k === 'p' || k === 'P')) return act(() => setTool('draw'));
    if (!ctrl && (k === 'v' || k === 'V' || k === 's' || k === 'S')) return act(() => setTool('select'));
    if (!ctrl && (k === 'q' || k === 'Q')) return act(quantize);
    if (!ctrl && (k === '1' || k === '2' || k === '3')) return act(() => toggleCh(['notes', 'song', 'voice'][+k - 1]));
    if (!ctrl && k === 'Tab') return act(() => setLayout(PV() ? 'roll' : 'piano'));
    if (!ctrl && (k === 'm' || k === 'M')) return act(() => { metronome = !metronome; syncBar(); });
    const pitchKeys = PV() ? ['ArrowRight', 'ArrowLeft'] : ['ArrowUp', 'ArrowDown'];
    const timeKeys = PV() ? ['ArrowUp', 'ArrowDown'] : ['ArrowRight', 'ArrowLeft'];
    if (drag && (drag.kind === 'move' || drag.kind === 'resize') && (pitchKeys.includes(k) || timeKeys.includes(k))) {
      return act(() => (pitchKeys.includes(k) ? nudgeDrag(0, (k === pitchKeys[0] ? 1 : -1) * (e.shiftKey ? 12 : 1)) : nudgeDrag((k === timeKeys[0] ? 1 : -1) * (e.shiftKey ? barLen() : snapDiv ? snapTicks() : M.tpq / 4), 0)));
    }
    if (pitchKeys.includes(k)) return act(() => shiftPitch((k === pitchKeys[0] ? 1 : -1) * (e.shiftKey ? 12 : 1)));
    if (timeKeys.includes(k)) return act(() => shiftTime((k === timeKeys[0] ? 1 : -1) * (e.shiftKey ? barLen() : snapDiv ? snapTicks() : M.tpq / 4)));
  }
  const barLen = () => (barsTo(playhead)[0] || { len: M.tpq * 4 }).len;
  function del() { if (!sel.size) return; begin(); M.notes = M.notes.filter((n) => !sel.has(n)); sel.clear(); commit(); }
  function copy() {
    if (!sel.size) return;
    const list = [...sel];
    const a = Math.min(...list.map((n) => n.on));
    clipboard = list.map((n) => ({ ...n, on: n.on - a, off: n.off - a }));
    P.app.showToast(`Copied ${list.length} note${list.length > 1 ? 's' : ''}. Ctrl+V puts them at the playhead.`, 2500);
  }
  function paste() {
    if (!clipboard) return;
    begin();
    const at = snapDiv ? snap(playhead) : Math.round(playhead);
    const added = clipboard.map((n) => ({ ...n, on: n.on + at, off: n.off + at }));
    M.notes.push(...added);
    sel = new Set(added);
    commit();
  }
  function duplicate() {
    if (!sel.size) return;
    begin();
    const list = [...sel];
    const a = Math.min(...list.map((n) => n.on)), b = Math.max(...list.map((n) => n.off));
    // (to the next bar line when the selection is whole bars, else straight after it)
    const span = b - a;
    const added = list.map((n) => ({ ...n, on: n.on + span, off: n.off + span }));
    M.notes.push(...added);
    sel = new Set(added);
    commit();
  }
  function shiftPitch(d) {
    if (!sel.size) return;
    const list = [...sel];
    if (list.some((n) => n.midi + d < LO || n.midi + d > HI)) return;
    begin();
    for (const n of list) n.midi += d;
    commit();
    preview(list[0].midi);
  }
  function shiftTime(d) {
    if (!sel.size) return;
    const list = [...sel];
    if (list.some((n) => n.on + d < 0)) return;
    begin();
    for (const n of list) { n.on += d; n.off += d; }
    commit();
  }
  // Notes onto the grid: starts and ends (the selection, or every note when none is selected)
  function quantize() {
    if (!snapDiv) { P.app.showToast('Pick a grid first (Snap), then Q lines the notes up with it.', 3500); return; }
    const list = sel.size ? [...sel] : M.notes;
    begin();
    for (const n of list) {
      const on = snap(n.on);
      const off = Math.max(on + snapTicks(), snap(n.off));
      n.on = on; n.off = off;
    }
    commit();
    P.app.showToast(`Lined up ${list.length} note${list.length > 1 ? 's' : ''} with the grid.`, 2500);
  }
  function setPartOfSelection(id) {
    if (!sel.size) return;
    begin();
    for (const n of sel) n.hand = id;
    commit();
  }

  // ---------------------------------------------------------------- the bar above the roll
  const HELP_ROLL = 'Double-click or use Draw to add notes · drag to move, drag the end to stretch · right-click deletes · ↑↓ pitch (Shift: octave) · ←→ nudge · Ctrl+C / V / D copy, paste, duplicate · Q quantize · Space plays · Tab: piano layout · Ctrl+scroll zooms across, Alt+scroll makes rows taller (or the ↕ buttons)';
  const HELP_PIANO = 'Double-click or use Draw to add notes · drag to move, drag the top to stretch · right-click deletes · ←→ pitch (Shift: octave) · ↑↓ nudge · Ctrl+C / V / D copy, paste, duplicate · Q quantize · Space plays · Tab: roll layout · scroll moves through the song, Ctrl+scroll zooms';
  function setTool(t) { tool = t; syncBar(); }
  function syncBar() {
    if (!M) return;
    for (const b of $('neTool').children) b.classList.toggle('on', b.dataset.v === tool);
    for (const b of $('neLayout').children) b.classList.toggle('on', b.dataset.v === layout);
    $('neRowIn').parentElement.style.display = PV() ? 'none' : ''; // (row height is a roll thing)
    $('neHelp').textContent = PV() ? HELP_PIANO : HELP_ROLL;
    $('nePlay').innerHTML = play.on ? '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
    $('neTime').textContent = timeText();
    syncBpm();
    $('neSnap').value = String(snapDiv);
    $('neClick').classList.toggle('on', metronome);
    // parts: the one new notes go in, each with a speaker to mute it while you listen
    const counts = new Map();
    for (const n of M.notes) counts.set(n.hand, (counts.get(n.hand) || 0) + 1);
    $('neParts').innerHTML = M.parts.filter((p) => !isFound(p.id)).map((p) => partChip(p, counts)).join('') +
      `<button id="neAddPart" class="ne-add" title="Add a part: a singer's melody, another instrument">+ Part</button>`;
    syncDet(counts);
    const n = sel.size;
    $('neSel').classList.toggle('none', !n); // (its room kept when nothing is selected, so the notes below don't jump)
    $('neSelCount').textContent = n + ' selected';
    syncTempos();
    const ts = M.timeSigs[0] || { num: 4, den: 4 };
    $('neTimeSig').value = ts.num + '/' + ts.den;
    const k = M.keySigs[0] || { fifths: 0, minor: false };
    $('neKey').value = k.fifths + '|' + (k.minor ? 1 : 0);
    syncFoundKey(k);
    $('neScale').classList.toggle('on', scaleDim);
    $('neScale').setAttribute('aria-pressed', scaleDim);
    if (document.activeElement !== $('neTitle')) $('neTitle').value = M.title;
    $('neState').textContent = saveState();
    $('neState').classList.toggle('dirty', dirty);
    $('neUndo').disabled = !undoStack.length;
    $('neRedo').disabled = !redoStack.length;
    $('neReset').hidden = !(source && source.edited);
    $('neSave').textContent = source && source.libId && source.kind === 'midi' ? 'Save' : 'Save to library';
  }

  // The key the notes sound like they're in, worked out from them (your own notes; the found ones while
  // there are none), shown small beside the key the song is set to. Clicking it sets the song to it.
  let foundKey = null, foundSig = '';
  function syncFoundKey(k) {
    const own = realNotes(), list = own.length ? own : M.notes;
    const sig = list.length + ':' + (list.length ? list[0].on + '/' + list[list.length - 1].off : '') + ':' + undoStack.length;
    if (sig !== foundSig) {
      foundSig = sig;
      foundKey = list.length >= 8 ? P.songKey({ notes: list.map((n) => ({ midi: n.midi, dur: tickToSec(n.off) - tickToSec(n.on) })) }) : null;
    }
    const b = $('neFoundKey');
    b.hidden = !foundKey;
    if (!foundKey) return;
    const same = foundKey.fifths === k.fifths && foundKey.minor === !!k.minor;
    b.textContent = 'found: ' + foundKey.name;
    b.classList.toggle('same', same);
    b.disabled = same;
    b.title = same ? 'The notes sound like they’re in ' + foundKey.name + ', the key the song is set to'
      : 'The notes sound like they’re in ' + foundKey.name + '. Click to set the song to it (the notes stay as they are)';
  }

  function fillKeySelect() {
    const sel = $('neKey');
    const T = P.Transpose;
    let h = '<optgroup label="Major">';
    for (let f = -7; f <= 7; f++) h += `<option value="${f}|0">${T.keyName(f, false)} (${T.sigText(f)})</option>`;
    h += '</optgroup><optgroup label="Minor">';
    for (let f = -7; f <= 7; f++) h += `<option value="${f}|1">${T.keyName(f, true)} (${T.sigText(f)})</option>`;
    sel.innerHTML = h + '</optgroup>';
  }

  // ---------------------------------------------------------------- open, save, close
  const isOpen = () => !$('noteEditor').hidden;
  // Where Back goes: to the song you were practising when the editor was opened from it ("Edit notes"),
  // else (a new song, or editing from the library) to the library
  let backToSong = false;
  async function open(opts = {}) {
    backToSong = !!opts.fromSong && !opts.fresh;
    $('neBack').title = backToSong ? 'Back to the song (Esc)' : 'Back to your songs (Esc)';
    const st = S();
    if (st.playing) P.app.togglePlay();
    const key = opts.fresh ? 'new' : st.songKey;
    const libId = !opts.fresh && /^lib:/.test(key || '') ? key.slice(4) : null;
    let entry = null;
    if (libId) entry = (await P.Library.list()).find((e) => e.id === libId) || null;
    source = { key, libId, kind: entry ? entry.kind : null, edited: !!(entry && entry.original), fresh: !!opts.fresh };
    if (opts.fresh) M = blankModel(opts.title || 'New song');
    else {
      const song = st.origSong || st.baseSong;
      if (!song || !song.notes || song.chordOnly) { P.app.showToast('This song has no notes to edit. A chord sheet is edited as text.', 4000); return; }
      M = fromSong(song, (entry && entry.title) || song.title || 'Song');
    }
    savedMidi = opts.fresh ? null : fileBytes(); // (as it is in the library)
    // unsaved edits from last time
    const dr = readDraft();
    if (dr && dr.key === key && dr.model && confirm(`You have edits to "${dr.model.title}" from ${new Date(dr.at).toLocaleString()} that weren't saved. Bring them back?`)) {
      M = dr.model;
      dirty = true;
    } else dirty = false;
    const draftBack = dirty;
    segCache = null;
    sel = new Set();
    undoStack = []; redoStack = [];
    muted.clear();
    hid.clear();
    check = null;
    drawPart = 'R';
    playhead = 0;
    $('noteEditor').hidden = false;
    peek.used = false;
    stale = false;
    savedAt = 0;
    clearInterval(autoTimer);
    autoTimer = setInterval(autoSave, 10000);
    audioOffset = 0;
    if (appVoice == null) appVoice = P.Synth.voice;
    useSound(noteSound);
    syncRef();
    applyMix();
    resize();
    // start where the notes are: the first bar, around the middle of the song's range
    const ms = M.notes.map((n) => n.midi);
    const mid = ms.length ? (Math.min(...ms) + Math.max(...ms)) / 2 : 66;
    view.ppq = 90;
    view.scrollTick = 0;
    view.scrollY = (HI - mid) * view.row - (canvasH() - top0()) / 2;
    clampScroll();
    syncBar();
    draw();
    cv.focus();
    // the recording kept with this song
    if (libId) {
      await loadKept(libId);
      await loadFound(libId, draftBack);
    }
    syncFind();
    syncCheck();
  }
  function close(force, toLibrary) {
    if (!force && dirty && !confirm('Leave without saving? Your edits stay as a draft: open the editor on this song again to bring them back.')) return;
    stopPlay();
    saveDraft();
    clearRef(false);
    $('noteEditor').hidden = true;
    restoreVolume();
    if (appVoice != null) { P.Synth.setVoice(appVoice); appVoice = null; }
    clearInterval(autoTimer);
    // (the piano view showed the unsaved edits, or saving went on quietly: back to the song as it's saved)
    // (Back goes on to the library, with the song as it's saved loaded behind it)
    const lib = () => { if (toLibrary) P.app.showLibrary(true); };
    if ((peek.used || stale) && source.libId) P.Library.open(source.libId).then(({ entry, song }) => P.app.loadSong(song, entry.title, 'lib:' + entry.id, entry.instrument || 'piano')).catch(() => {}).then(lib);
    else lib();
    peek.used = false;
    stale = false;
  }

  // Saving by itself every 10 seconds, while there are changes: into the song (a MIDI song, or one made here; a
  // new song goes into your library under Create the first time). Quietly: the app takes the saved song up when
  // you leave the editor. (A song from sheet music or Guitar Pro keeps its edits as a draft until you save a copy.)
  let autoTimer = 0, autoSoon = 0, stale = false, autoBusy = false;
  let changedAt = 0;
  let savedMidi = null; // (the song as last saved, to tell whether anything in it is still unsaved)
  const sameBytes = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
  // what the line under the title says: saving, saved (and when), or why it isn't
  function saveState() {
    if (autoBusy) return 'Saving…';
    const at = savedAt ? ' at ' + new Date(savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    if (!dirty) return source && source.fresh ? '' : 'Saved' + at;
    if (!opt.auto || !canAutoSave()) return 'Not saved yet';
    if (!realNotes().length && (source.fresh || !source.libId)) return 'Not saved yet: keep or draw some notes first';
    if (!realNotes().length && (source.kind !== 'midi' || !M.notes.length)) return savedAt > changedAt ? 'Found notes saved' + at : 'Saving…';
    return 'Saving…';
  }
  const canAutoSave = () => source && ((source.libId && source.kind === 'midi') || source.fresh);
  // the song's file as it would be saved now (with only found notes, those go in it, so it still has notes)
  const fileBytes = () => toMidi(M, !realNotes().length);
  async function autoSave() {
    // (only found notes, in a song that can't take them into its file: those are kept apart from it)
    if (opt.auto && isOpen() && dirty && !autoBusy && M && !realNotes().length && source && source.libId && (source.kind !== 'midi' || !M.notes.length)) {
      autoBusy = true;
      try { await saveFound(source.libId); savedAt = Date.now(); } catch (e) { console.warn('Autosave failed:', e); } finally { autoBusy = false; syncBar(); }
      return;
    }
    if (!opt.auto || !isOpen() || !dirty || autoBusy || drag || !M || !canAutoSave()) return;
    if (!M.notes.length || (source.fresh && !realNotes().length)) return; // (nothing to save yet)
    autoBusy = true;
    syncBar();
    try {
      const bytes = fileBytes();
      const title = (M.title || 'Song').trim() || 'Song';
      if (source.fresh) {
        const { entry } = await P.Library.add(new File([bytes], title.replace(/[\\/:*?"<>|]/g, ' ') + '.mid'), { buf: bytes.buffer, title, custom: true });
        await P.Library.rename(entry.id, title);
        for (const k of loaded()) await refStore('readwrite', (st) => st.put({ id: k === 'song' ? entry.id : entry.id + '|voice', name: tracks[k].name, blob: tracks[k].blob, offset: audioOffset })).catch(() => {});
        source = { key: 'lib:' + entry.id, libId: entry.id, kind: 'midi', edited: false, fresh: false };
      } else {
        await P.Library.saveNotes(source.libId, bytes.buffer, title);
        source.edited = true;
      }
      await saveFound(source.libId);
      // (only if nothing changed while it saved)
      savedMidi = bytes;
      if (sameBytes(fileBytes(), bytes)) { dirty = false; dropDraft(); }
      stale = true;
      savedAt = Date.now();
    } catch (e) {
      console.warn('Autosave failed:', e);
    } finally { autoBusy = false; syncBar(); }
  }
  let savedAt = 0;

  async function save(asNew) {
    if (!M) return;
    if (!M.notes.length) { P.app.showToast('Add some notes first.', 3000); return; }
    stopPlay();
    const bytes = fileBytes();
    let title = (M.title || 'Song').trim() || 'Song';
    if (asNew && !source.fresh && title === (S().song && S().song.title)) { title += ' (copy)'; M.title = title; }
    try {
      let id;
      if (!asNew && source.libId && source.kind === 'midi') {
        await P.Library.saveNotes(source.libId, bytes.buffer, title);
        id = source.libId;
        source.edited = true;
      } else {
        const { entry } = await P.Library.add(new File([bytes], title.replace(/[\\/:*?"<>|]/g, ' ') + '.mid'), { buf: bytes.buffer, title, custom: true });
        id = entry.id;
        await P.Library.rename(id, title); // (the title as typed, not as the file name gets it)
        // the recording goes with the new song too
        for (const k of loaded()) await refStore('readwrite', (s) => s.put({ id: k === 'song' ? id : id + '|voice', name: tracks[k].name, blob: tracks[k].blob, offset: audioOffset })).catch((e) => console.warn(e));
        source = { key: 'lib:' + id, libId: id, kind: 'midi', edited: false, fresh: false };
      }
      await saveFound(id);
      dirty = false;
      savedMidi = bytes;
      savedAt = Date.now();
      dropDraft();
      peek.used = false;
      stale = false;
      const { entry, song } = await P.Library.open(id);
      const keepPlay = new Set(S().play);
      await P.app.loadSong(song, entry.title, 'lib:' + id, entry.instrument || 'piano');
      // (the parts you had on stay on, where the song still has them)
      if ([...keepPlay].some((h) => song.notes.some((n) => n.hand === h))) { S().play = keepPlay; P.app.refreshParts && P.app.refreshParts(); }
      syncBar();
      P.app.showToast(asNew || !source.edited ? `Saved <b>${esc(entry.title)}</b> to your library. Its sheet music is written from your notes.` : `Saved. The sheet music and falling notes now follow your edits.`, 4500);
    } catch (e) {
      console.error(e);
      P.app.showToast("Couldn't save: " + esc(e.message), 7000);
    }
  }
  async function resetEdits() {
    if (!source.libId || !confirm('Go back to the file as it was imported? Every note edit saved since will be lost.')) return;
    await P.Library.restoreOriginal(source.libId);
    dropDraft();
    const { entry, song } = await P.Library.open(source.libId);
    await P.app.loadSong(song, entry.title, 'lib:' + entry.id, entry.instrument || 'piano');
    source.edited = false;
    source.kind = entry.kind;
    M = fromSong(song, entry.title);
    savedMidi = fileBytes();
    segCache = null; sel.clear(); undoStack = []; redoStack = []; dirty = false;
    syncBar(); draw();
    P.app.showToast('Back to the original file.', 3000);
  }

  // A small menu at the pointer: [{ label, run, danger, off }]
  function partMenu(x, y, items) {
    let m = $('neMenu');
    if (!m) {
      m = document.createElement('div');
      m.id = 'neMenu';
      m.className = 'ne-menu';
      document.body.appendChild(m);
      document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#neMenu')) m.hidden = true; }, true);
      window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.hidden) { m.hidden = true; e.stopImmediatePropagation(); } }, true);
    }
    m.innerHTML = items.map((it, i) => `<button data-i="${i}"${it.off ? ' disabled' : ''} class="${it.danger ? 'danger' : ''}">${esc(it.label)}</button>`).join('');
    m.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; m.hidden = true; items[+b.dataset.i].run(); };
    m.hidden = false;
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
    m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    cv = $('neCanvas');
    g = cv.getContext('2d');
    new ResizeObserver(() => isOpen() && resize()).observe(cv.parentElement);
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('pointerleave', () => { if (hoverKey != null) { hoverKey = null; draw(); } });
    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', (e) => { if (isOpen() && !(P.Theory && P.Theory.isOpen)) e.stopImmediatePropagation(); }, true);
    $('noteEditBtn').onclick = () => open({ fromSong: true });
    $('newSongBtn').onclick = () => open({ fresh: true });
    $('editMidiBtn').onclick = () => $('editMidiFile').click();
    $('editMidiFile').onchange = () => { const f = $('editMidiFile').files[0]; $('editMidiFile').value = ''; if (f) editFile(f); };
    $('neBack').onclick = () => close(false, !backToSong);
    $('neSave').onclick = () => save(false);
    $('neSaveNew').onclick = () => save(true);
    $('neReset').onclick = resetEdits;
    $('neUndo').onclick = undo;
    $('neRedo').onclick = redo;
    $('nePlay').onclick = () => (play.on ? stopPlay() : startPlay());
    $('neStart').onclick = () => { stopPlay(); playhead = 0; view.scrollTick = 0; syncBar(); draw(); };
    $('neClick').onclick = () => { metronome = !metronome; syncBar(); };
    $('neTool').onclick = (e) => { const b = e.target.closest('button'); if (b) setTool(b.dataset.v); };
    $('neSnap').onchange = () => { const v = $('neSnap').value; snapDiv = v === 'T8' || v === 'T16' ? v : +v; syncBar(); draw(); };
    $('neZoomIn').onclick = () => { view.ppq = Math.min(600, view.ppq * 1.3); draw(); };
    $('neZoomOut').onclick = () => { view.ppq = Math.max(12, view.ppq / 1.3); draw(); };
    // taller or shorter rows, keeping the key in the middle of the roll where it is
    const rowZoom = (f) => {
      const yMid = top0() + (canvasH() - top0()) / 2, mid = (yMid - top0() + view.scrollY) / view.row;
      view.row = Math.max(7, Math.min(40, view.row * f));
      view.scrollY = mid * view.row - (yMid - top0());
      clampScroll(); draw();
    };
    $('neRowIn').onclick = () => rowZoom(1.25);
    $('neRowOut').onclick = () => rowZoom(1 / 1.25);
    $('neQuant').onclick = quantize;
    $('neDel').onclick = del;
    $('neSelPart').onchange = () => { const v = $('neSelPart').value; if (v) setPartOfSelection(v); $('neSelPart').value = ''; };
    $('neSelPart').onfocus = () => { $('neSelPart').innerHTML = '<option value="">Move to part…</option>' + M.parts.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join(''); };
    $('neParts').onclick = (e) => {
      const mb = e.target.closest('[data-mute]');
      if (mb) { const id = mb.dataset.mute; if (muted.has(id)) muted.delete(id); else muted.add(id); syncBar(); draw(); return; }
      if (e.target.closest('#neAddPart')) {
        begin();
        const used = new Set(M.parts.map((p) => p.id));
        let k = 0;
        while (used.has(P.melodyId(k))) k++;
        const n = M.parts.filter((p) => P.isMelody(p.id)).length;
        M.parts.push({ id: P.melodyId(k), name: n ? 'Melody ' + (n + 1) : 'Melody', program: 53 });
        drawPart = P.melodyId(k);
        commit();
        P.app.showToast('Added a part. Double-click its name to rename it.', 3000);
        return;
      }
      const chip = e.target.closest('.ne-part');
      if (!chip || e.target.closest('[contenteditable="true"]')) return;
      if (sel.size) setPartOfSelection(chip.dataset.id);
      drawPart = chip.dataset.id;
      syncBar();
    };
    // right-click a part: rename it or delete it (the hands are always there)
    $('neParts').oncontextmenu = (e) => {
      const chip = e.target.closest('.ne-part');
      if (!chip) return;
      e.preventDefault();
      const id = chip.dataset.id;
      const p = M.parts.find((x) => x.id === id);
      const count = M.notes.filter((n) => n.hand === id).length;
      const hand = id === 'R' || id === 'L';
      if (isFound(id)) {
        partMenu(e.clientX, e.clientY, [
          { label: 'Keep: put its notes in the Right hand', off: !count, run: () => keepFound(id, 'R') },
          { label: 'Keep: split them into the hands at middle C', off: !count, run: () => keepFound(id, 'split') },
          { label: 'Keep: put them in the Left hand', off: !count, run: () => keepFound(id, 'L') },
          { label: 'Keep it as a part of its own', off: !count, run: () => keepFound(id, 'part') },
          { label: 'Rename', run: () => chip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) },
          { label: count ? `Delete it and its ${count} found note${count > 1 ? 's' : ''}` : 'Delete it', danger: true, run: () => {
            begin(); M.notes = M.notes.filter((n) => n.hand !== id); M.parts = M.parts.filter((x) => x.id !== id); muted.delete(id); hid.delete(id); if (drawPart === id) drawPart = 'R'; sel.clear(); commit();
          } },
        ]);
        return;
      }
      partMenu(e.clientX, e.clientY, hand
        ? [{ label: count ? `Delete its ${count} note${count > 1 ? 's' : ''}` : 'No notes in it', off: !count, danger: true, run: () => { begin(); M.notes = M.notes.filter((n) => n.hand !== id); sel.clear(); commit(); } }]
        : [
          { label: 'Rename', run: () => chip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) },
          { label: count ? `Delete this part and its ${count} note${count > 1 ? 's' : ''}` : 'Delete this part', danger: true, run: () => {
            begin();
            M.notes = M.notes.filter((n) => n.hand !== id);
            M.parts = M.parts.filter((x) => x.id !== id);
            muted.delete(id);
            if (drawPart === id) drawPart = 'R';
            sel.clear();
            commit();
            P.app.showToast(`Deleted <b>${esc(p.name)}</b>. Ctrl+Z brings it back.`, 4000);
          } },
        ]);
    };
    $('neParts').ondblclick = (e) => {
      const chip = e.target.closest('.ne-part');
      if (!chip || chip.dataset.id === 'R' || chip.dataset.id === 'L') return;
      const nm = chip.querySelector('.ne-pname');
      nm.contentEditable = 'true';
      nm.focus();
      document.getSelection().selectAllChildren(nm);
      const done = () => {
        nm.contentEditable = 'false';
        const p = M.parts.find((x) => x.id === chip.dataset.id);
        const v = nm.textContent.trim();
        if (p && v && v !== p.name) { begin(); p.name = v.slice(0, 40); commit(); } else syncBar();
      };
      nm.onblur = done;
      nm.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); nm.blur(); } if (k.key === 'Escape') { nm.textContent = ''; nm.blur(); } };
    };
    $('neTitle').onchange = () => { begin(); M.title = $('neTitle').value.trim() || M.title; commit(); };
    // (the tempo where the playhead is)
    $('neTempo').onchange = () => { if (!M.tempos.length) M.tempos.push({ tick: 0, uspq: 500000 }); setSectionBpm(sectionAt(playhead), +$('neTempo').value || 120); };
    $('neTimeSig').onchange = () => {
      const [num, den] = $('neTimeSig').value.split('/').map(Number);
      begin();
      if (!M.timeSigs.length || M.timeSigs[0].tick > 0) M.timeSigs.unshift({ tick: 0, num, den });
      else Object.assign(M.timeSigs[0], { num, den });
      commit();
    };
    $('neFoundKey').onclick = () => {
      if (!foundKey) return;
      $('neKey').value = foundKey.fifths + '|' + (foundKey.minor ? 1 : 0);
      $('neKey').onchange();
      $('neFoundKey').blur();
    };
    $('neKey').onchange = () => {
      const [f, mi] = $('neKey').value.split('|').map(Number);
      begin();
      if (!M.keySigs.length || M.keySigs[0].tick > 0) M.keySigs.unshift({ tick: 0, fifths: f, minor: !!mi });
      else Object.assign(M.keySigs[0], { fifths: f, minor: !!mi });
      commit();
    };
    // the recording
    $('neMix').innerHTML = mixHtml(true);
    $('nePeekMix').innerHTML = mixHtml(false);
    wireMix($('neMix'));
    wireMix($('nePeekMix'));
    $('nePiano').onclick = showPiano;
    wireOverview();
    const setPop = (show) => { $('neSettings').hidden = !show; $('neSetBtn').setAttribute('aria-expanded', show); };
    $('neSetBtn').onclick = (e) => {
      e.stopPropagation();
      $('neOptFollow').checked = opt.follow; $('neOptAuto').checked = opt.auto; $('neOptLen').value = String(opt.len);
      $('neOptZoom').value = localStorage.getItem('karambit.uiZoom') || 'auto';
      setPop($('neSettings').hidden);
    };
    document.addEventListener('pointerdown', (e) => { if (!$('neSettings').hidden && !e.target.closest('.ne-setwrap')) setPop(false); });
    $('neOptFollow').onchange = () => { opt.follow = $('neOptFollow').checked; saveOpt(); if (opt.follow) { clampScroll(); draw(); } };
    $('neOptAuto').onchange = () => { opt.auto = $('neOptAuto').checked; saveOpt(); syncBar(); };
    $('neOptLen').onchange = () => { opt.len = +$('neOptLen').value; saveOpt(); };
    $('neOptZoom').onchange = () => { if (P.UiZoom) P.UiZoom.choose($('neOptZoom').value); };
    $('neSettings').addEventListener('keydown', (e) => { if (e.key === 'Escape') setPop(false); });
    $('neScale').onclick = () => { scaleDim = !scaleDim; localStorage.setItem('karambit.neScale', scaleDim ? '1' : ''); syncBar(); draw(); $('neScale').blur(); };
    $('neTheory').onclick = () => { $('theory').classList.add('over-editor'); P.Theory.open(true); };
    // (back from Theory to the editor)
    new MutationObserver(() => { const t = $('theory').classList; if (t.contains('hidden') && t.contains('over-editor')) t.remove('over-editor'); }).observe($('theory'), { attributes: true, attributeFilter: ['class'] });
    wireTempos();
    wireFind();
    wireDet();
    wireCheck();
    $('neFindBeat').onclick = findBeat;
    $('neLayout').onclick = (e) => { const b = e.target.closest('button'); if (b) { setLayout(b.dataset.v); b.blur(); cv.focus(); } };
    $('nePeekBack').onclick = backToEditor;
    $('neRefFile').onchange = () => { const f = $('neRefFile').files[0]; $('neRefFile').value = ''; if (f) pickRef(f, pickFor); };
    $('neRefOff').onchange = () => { audioOffset = +$('neRefOff').value || 0; saveRefOffset(); rescoreSoon(); draw(); if (play.on) { stopPlay(); startPlay(); } };
    window.addEventListener('beforeunload', saveDraft);
    fillKeySelect();
  }

  // Files dropped while the editor is open: a recording to play along
  function dropFiles(files) {
    const audio = files.filter((x) => /^audio\/|\.(mp3|wav|ogg|flac|m4a|aac|opus|webm)$/i.test(x.type + ' ' + x.name));
    // (a file named like vocals goes to the voice, anything else to the song; a second file fills whichever is left)
    const isVoice = (f) => /vocal|voice|acapella|a cappella|sing/i.test(f.name);
    const used = new Set();
    for (const f of audio.slice(0, 2)) {
      let k = isVoice(f) ? 'voice' : 'song';
      if (used.has(k)) k = k === 'song' ? 'voice' : 'song';
      used.add(k);
      pickRef(f, k);
    }
    if (!audio.length) P.app.showToast('Drop a recording here (MP3, WAV, FLAC...). To edit a MIDI file, use <b>Edit a MIDI file</b> under Create in your library.', 6000);
  }

  // ---------------------------------------------------------------- the piano view: the edits as Karambit shows songs
  // (falling notes onto the keyboard, the sheet music), without saving; the recording follows the song there too
  const peek = { on: false, used: false, raf: 0, last: null, still: 0 };
  async function showPiano() {
    if (!M || !M.notes.length) { P.app.showToast('Add some notes first.', 3000); return; }
    stopPlay();
    let song;
    try { song = P.parseMidi(fileBytes().buffer); } catch (e) { P.app.showToast("Couldn't show it: " + esc(e.message), 6000); return; }
    const at = tickToSec(playhead);
    await P.app.loadSong(song, M.title, 'edit:' + (source.libId || 'new'), 'piano');
    if (at > 0.5) P.app.seekTo(at);
    $('noteEditor').hidden = true;
    $('nePeek').hidden = false;
    peek.on = peek.used = true;
    peek.last = null;
    applyMix();
    cancelAnimationFrame(peek.raf);
    peek.raf = requestAnimationFrame(followSong);
  }
  // the recording kept in time with the song as it plays in the piano view (paused while it waits for you)
  function followSong() {
    if (!peek.on) return;
    const st = S();
    const now = performance.now();
    const moving = st.playing && peek.last != null && st.time !== peek.last;
    if (st.time !== peek.last) peek.still = now;
    peek.last = st.time;
    const go = st.playing && (moving || now - peek.still < 150);
    const want = st.time + audioOffset;
    for (const el of els()) {
      if (go && want >= 0 && want < (el.duration || Infinity)) {
        el.playbackRate = st.tempo || 1;
        if (Math.abs(el.currentTime - want) > 0.2) el.currentTime = want;
        if (el.paused) el.play().catch(() => {});
      } else if (!el.paused) el.pause();
    }
    peek.raf = requestAnimationFrame(followSong);
  }
  function backToEditor() {
    if (S().playing) P.app.togglePlay();
    peek.on = false;
    cancelAnimationFrame(peek.raf);
    for (const el of els()) { el.pause(); el.playbackRate = 1; }
    $('nePeek').hidden = true;
    $('noteEditor').hidden = false;
    applyMix();
    resize();
    cv.focus();
  }

  // A MIDI file opened straight into the editor (a transcription to fix up): kept under Create
  // A MIDI file of a song with only some of its notes (an easier version without its ghost notes),
  // keeping the song's tempo, time and key signatures and words. (Leaves the editor's own song alone.)
  function songMidi(song, title, keep) {
    const prev = [M, segCache];
    try {
      const m = fromSong(song, title);
      M = m; segCache = null;
      const st = (sec) => Math.max(0, Math.round(secToTick(sec)));
      m.notes = song.notes.filter(keep).map((n) => ({ midi: n.midi, on: st(n.start), off: Math.max(st(n.start) + 1, st(n.start + n.dur)), hand: n.hand || 'R', vel: n.vel || 80 }))
        .sort((a, b) => a.on - b.on || a.midi - b.midi);
      return toMidi(m);
    } finally { [M, segCache] = prev; }
  }

  async function editFile(file) {
    try {
      const { entry } = await P.Library.add(file, { custom: true });
      const { song } = await P.Library.open(entry.id);
      if (!song.notes || !song.notes.length) throw new Error('it has no notes');
      await P.app.loadSong(song, entry.title, 'lib:' + entry.id, 'piano');
      await open();
    } catch (e) {
      console.error(e);
      P.app.showToast("Couldn't open that file: " + esc(e.message), 7000);
    }
  }

  P.NoteEditor = { songMidi, editFile, dropFiles, get previewing() { return peek.on; }, open, close, get isOpen() { return isOpen(); }, toMidi, fromSong };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
