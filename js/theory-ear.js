// Train your ear: the skills behind playing a song by ear, each a practice section on the Theory page.
//   Notes in a key      the key is set by a few chords, then one note: which step of the scale is it?
//   Chord notes         a chord plays: find its notes on the keyboard (or your piano)
//   Chord progressions  a few chords in a key: name them by number (I, IV, V, vi...)
//   Play it back        a short tune: play it back on your piano (microphone, MIDI or computer keys) or the keys here
// Each has "Hear it once": the sound plays a single time, and if you can't get it, you skip it.
(function () {
  const P = window.PIANO;
  const T = P.Theory, L = T.lib;
  const { esc } = L;
  const $ = (id) => document.getElementById(id);
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('keyfall.' + k) || 'null'); localStorage.setItem('keyfall.' + k, JSON.stringify(v)); } catch (e) { return null; } };
  const PCN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const KEYN = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']; // (major keys, as usually written)
  const FLATN = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  // (sharps or flats as the key or chord would write them: flats for F, B♭, E♭, A♭, D♭)
  const SHARPN = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const noteName = (m, flats) => (flats === true ? FLATN : flats === false ? SHARPN : PCN)[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const flatKey = (pc) => [1, 3, 5, 8, 10].includes(pc);
  const MAJ = [0, 2, 4, 5, 7, 9, 11];
  const rnd = (n) => Math.floor(Math.random() * n);
  const pick = (a) => a[rnd(a.length)];
  const pcOf = (m) => ((m % 12) + 12) % 12;
  const chip = (attr, v, cur, label, title = '') => `<button data-${attr}="${v}" class="${v === cur ? 'on' : ''}"${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
  const check = (attr, on, label, title = '') => `<label class="th-check"${title ? ` title="${esc(title)}"` : ''}><input type="checkbox" data-${attr} ${on ? 'checked' : ''}> ${label}</label>`;
  const stats = (s) => `<div class="th-stats"><div><b>${s.right}</b><span>right</span></div><div><b>${s.wrong}</b><span>wrong</span></div><div><b>${s.streak}</b><span>in a row</span></div><div><b>${s.best}</b><span>best run</span></div></div>`;
  const newStats = (k) => ({ right: 0, wrong: 0, streak: 0, best: store(k) || 0, key: k });
  function scoreRight(s) { s.right++; s.streak++; if (s.streak > s.best) { s.best = s.streak; store(s.key, s.best); } }
  function scoreWrong(s) { s.wrong++; s.streak = 0; }
  const ONCE_TIP = 'The sound plays one time only. If you can\'t get it, skip it';

  // ---------------------------------------------------------------- sound
  // events: [{ t, midis, dur, vel }], t in seconds from now. Returns when it ends (performance.now() time).
  let busyUntil = 0; // (the microphone ignores what it hears while the app itself is playing)
  function sched(events) {
    L.stopSound();
    const ctx = P.Synth.ensure();
    const t0 = ctx.currentTime + 0.05;
    let end = 0;
    for (const e of events) {
      for (const m of e.midis) P.Synth.play(m, e.dur, e.vel || 80, t0 + e.t);
      end = Math.max(end, e.t + e.dur);
    }
    busyUntil = performance.now() + (end + 0.35) * 1000;
    return busyUntil;
  }
  const one = (m) => { P.Synth.ensure(); P.Synth.play(m, 0.6, 80); };
  // (a sound from the speakers, not the player: from the mic, ignored while the app plays and just after)
  const fromMic = (source) => source === 'mic' || source === 'mic-any';
  const micQuiet = (source) => fromMic(source) && performance.now() < busyUntil;
  let lastMic = { m: -1, at: 0 };
  function micRepeat(midi, source) { // (one held note heard twice)
    if (!fromMic(source)) return false;
    const now = performance.now(), same = lastMic.m === midi && now - lastMic.at < 450;
    lastMic = { m: midi, at: now };
    return same;
  }

  // The key, from its chords: I, IV, V, I (with a bass under them), the tonic t a note around middle C
  const cadence = (t, at = 0) => [
    { t: at, midis: [t - 12, t, t + 4, t + 7], dur: 0.55 },
    { t: at + 0.6, midis: [t - 7, t, t + 5, t + 9], dur: 0.55 },
    { t: at + 1.2, midis: [t - 5, t - 1, t + 2, t + 7], dur: 0.55 },
    { t: at + 1.8, midis: [t - 12, t, t + 4, t + 7], dur: 0.9 },
  ];
  const tonicIn = (fixedC) => (fixedC ? 60 : 55 + rnd(12)); // (a C, or any key from G3 to F♯4)

  // ---------------------------------------------------------------- a clickable keyboard, lo to hi
  // marks: midi -> class (sel, good, bad, miss, given, lit)
  function keyboard(lo, hi, marks = new Map()) {
    const black = (m) => [1, 3, 6, 8, 10].includes(pcOf(m));
    const W = 30, H = 112, BW = 18;
    let x = 0, s = '', bs = '';
    const xs = new Map();
    for (let m = lo; m <= hi; m++) {
      if (black(m)) continue;
      xs.set(m, x);
      s += `<g data-kb="${m}" class="wk ${marks.get(m) || ''}"><rect x="${x + 0.5}" y="0.5" width="${W - 1}" height="${H}" rx="3"/>${pcOf(m) === 0 ? `<text x="${x + W / 2}" y="${H - 9}">${noteName(m)}</text>` : ''}</g>`;
      x += W;
    }
    for (let m = lo; m <= hi; m++) {
      if (!black(m) || !xs.has(m - 1)) continue;
      const bx = xs.get(m - 1) + W - BW / 2;
      bs += `<g data-kb="${m}" class="bk ${marks.get(m) || ''}"><rect x="${bx}" y="0.5" width="${BW}" height="${H * 0.6}" rx="2"/></g>`;
    }
    return `<svg class="th-kb" viewBox="0 0 ${x + 1} ${H + 1}" style="max-width:${x + 1}px" aria-label="Keyboard: click the keys">${s}${bs}</svg>`;
  }
  const kbKey = (e) => { const k = e.target.closest('[data-kb]'); return k ? +k.dataset.kb : null; };

  // The play button and what's under it, the same in each section
  function playBtn(q, once, label = 'Play it') {
    if (!q) return '';
    if (once && q.heard) return `<button class="th-play th-big" disabled title="${esc(ONCE_TIP)}">Heard once</button>`;
    return `<button class="th-play th-big" data-xplay="1">▶ ${q.heard ? label + ' again' : label}</button>`;
  }
  const onceBox = (on) => check('xonce', on, 'Hear it once', ONCE_TIP);

  // ================================================================ Notes in a key
  const DEG = ['1', '♭2', '2', '♭3', '3', '4', '♯4', '5', '♭6', '6', '♭7', '7'];
  const SOL = ['do', 'ra', 're', 'me', 'mi', 'fa', 'fi', 'sol', 'le', 'la', 'te', 'ti'];
  const DLEVELS = { tri: [0, 4, 7], five: [0, 2, 4, 5, 7], all: MAJ, chrom: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
  const DG = Object.assign({ level: 'tri', keyC: false, wide: false, once: false }, store('earDeg') || {});
  const dst = newStats('earDegBest');
  let dq = null;
  function newDeg() {
    const set = DLEVELS[DG.level];
    let semi, tries = 0;
    do semi = pick(set); while (dq && semi === dq.semi && ++tries < 6);
    const tonic = tonicIn(DG.keyC);
    const oct = DG.wide ? pick([-12, 0, 0, 12]) : 0;
    dq = { tonic, semi, midi: tonic + semi + oct, heard: false, picked: null };
  }
  function playDeg() {
    if (!dq) return;
    if (DG.once && dq.heard) return;
    dq.heard = true;
    sched(cadence(dq.tonic).concat([{ t: 3.1, midis: [dq.midi], dur: 1.1, vel: 88 }]));
  }
  // after answering: the note walks home to 1, the pull that makes each step sound like itself
  function resolve() {
    const s = dq.semi, steps = [];
    if (s === 0) steps.push(dq.midi);
    else if (s <= 6) { steps.push(dq.midi); for (let i = MAJ.length - 1; i >= 0; i--) if (MAJ[i] < s) steps.push(dq.midi - s + MAJ[i]); }
    else { steps.push(dq.midi); for (const d of MAJ.concat(12)) if (d > s) steps.push(dq.midi - s + d); }
    sched(steps.map((m, i) => ({ t: i * 0.36, midis: [m], dur: i === steps.length - 1 ? 0.9 : 0.34 })));
  }
  function answerDeg(semi) {
    if (!dq || dq.picked != null) return;
    if (!dq.heard) { playDeg(); T.render(); return; }
    dq.picked = semi;
    if (semi === dq.semi) scoreRight(dst); else scoreWrong(dst);
    T.render();
    resolve();
  }
  function renderDeg() {
    if (!dq) newDeg();
    const set = DLEVELS[DG.level];
    const done = dq.picked != null, right = done && dq.picked === dq.semi;
    const btn = (s) => {
      const cls = done && s === dq.semi ? 'good' : done && s === dq.picked ? 'bad' : '';
      return `<button class="th-ans ${cls}" data-dans="${s}">${DEG[s]}<span>${SOL[s]}</span></button>`;
    };
    const ans = `<b>${DEG[dq.semi]}</b> (${SOL[dq.semi]}), ${esc(noteName(dq.midi, flatKey(pcOf(dq.tonic))))} in ${esc(KEYN[pcOf(dq.tonic)])} major`;
    return `<div class="th-explain th-narrow"><h3>Notes in a key</h3>
        <p>A few chords set the key, then one note plays. Which step of the scale is it? This is the main skill for working out a melody by ear: you stop hearing single notes and start hearing where each one sits in the key. After you answer, the note walks home to 1, so you hear its pull. You can answer on your piano too.</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Notes</span><div class="th-seg">${chip('dlevel', 'tri', DG.level, '1 3 5', 'The notes of the home chord: the easiest to hear')}${chip('dlevel', 'five', DG.level, '1 to 5')}${chip('dlevel', 'all', DG.level, 'All 7')}${chip('dlevel', 'chrom', DG.level, '+ in-between', 'The five notes outside the key too')}</div>
        <span class="th-dim th-lbl">Key</span><div class="th-seg">${chip('dkey', 'c', DG.keyC ? 'c' : 'any', 'C major')}${chip('dkey', 'any', DG.keyC ? 'c' : 'any', 'Any key')}</div>
        ${check('dwide', DG.wide, 'Other octaves', 'The note may be an octave above or below')}${onceBox(DG.once)}</div>
      <div class="th-ear">
        <div class="th-ear-top">${playBtn(dq, DG.once)}
          <div class="th-ear-msg">${!done ? `<span class="th-dim">${dq.heard ? 'Which step was the last note?' : 'Press play: chords, then the note.'}</span>` : right ? `<span class="good">✓ Yes: ${ans}</span>` : `<span class="bad">✗ It was ${ans}.</span> <button data-dhear="1">Hear it again</button>`}</div>
          ${done ? '<button class="th-play" data-xnext="1">Next →</button>' : dq.heard ? '<button data-xskip="1">Skip</button>' : ''}
        </div>
        <div class="th-answers th-deg">${set.map(btn).join('')}</div>
        ${stats(dst)}
      </div>
      <h4 class="th-h">How to get better at it</h4>
      <ul class="th-list"><li>Sing the note, then sing your way down (or up) the scale to 1. Counting the steps you sang gives the answer.</li>
        <li>Each step has a feel: 1 is home, 5 is open and stable, 3 is bright, 7 leans hard up to 1, 4 leans down to 3.</li>
        <li>Start with <b>1 3 5</b> until it's easy, then add notes. Change the key once a level feels solid, so you hear steps, not pitches.</li></ul>`;
  }

  T.addTab('degrees', {
    render: renderDeg,
    pianoKeys: true,
    micTargets: () => (dq && dq.heard && dq.picked == null ? [dq.midi] : []),
    onNote(midi, source) {
      if (!dq || dq.picked != null || micQuiet(source) || micRepeat(midi, source)) return;
      answerDeg(pcOf(midi - dq.tonic));
    },
    leave() { L.stopSound(); },
    key(e) {
      if (e.code === 'Space') { playDeg(); T.render(); return true; }
      if (e.code === 'Enter' && dq && dq.picked != null) { newDeg(); playDeg(); T.render(); return true; }
      return false;
    },
    click(e, t) {
      if (!t) return false;
      const d = t.dataset;
      if (d.dlevel) { DG.level = d.dlevel; store('earDeg', DG); newDeg(); T.render(); return true; }
      if (d.dkey) { DG.keyC = d.dkey === 'c'; store('earDeg', DG); newDeg(); T.render(); return true; }
      if (d.xplay) { playDeg(); T.render(); return true; }
      if (d.xnext) { newDeg(); playDeg(); T.render(); return true; }
      if (d.xskip) { dq.picked = -1; scoreWrong(dst); T.render(); resolve(); return true; }
      if (d.dhear) { sched(cadence(dq.tonic).concat([{ t: 3.1, midis: [dq.midi], dur: 1.1, vel: 88 }])); return true; }
      if (d.dans != null) { if (dq.picked != null) { one(dq.tonic + +d.dans); return true; } answerDeg(+d.dans); return true; }
      return false;
    },
    after(body) {
      const w = body.querySelector('[data-dwide]'); if (w) w.onchange = () => { DG.wide = w.checked; store('earDeg', DG); newDeg(); T.render(); };
      const o = body.querySelector('[data-xonce]'); if (o) o.onchange = () => { DG.once = o.checked; store('earDeg', DG); T.render(); };
    },
  });

  // ================================================================ Chord notes
  const CN_TYPES = [
    ['maj', 'Major', [0, 4, 7]], ['min', 'Minor', [0, 3, 7]], ['dim', 'Diminished', [0, 3, 6]], ['aug', 'Augmented', [0, 4, 8]],
    ['sus4', 'Sus4', [0, 5, 7]], ['dom7', 'Dominant 7th', [0, 4, 7, 10]], ['maj7', 'Major 7th', [0, 4, 7, 11]], ['min7', 'Minor 7th', [0, 3, 7, 10]],
  ];
  const CN_LO = 48, CN_HI = 83; // (C3 to B5 on the keys here)
  const CN = Object.assign({ types: ['maj', 'min'], inv: false, anyOct: false, bass: true, once: false }, store('earCN') || {});
  const cst = newStats('earCNBest');
  let cq = null;
  function newCN() {
    const types = CN_TYPES.filter((c) => CN.types.includes(c[0]));
    if (!types.length) { cq = null; return; }
    const ty = pick(types);
    let notes = ty[2].slice();
    if (CN.inv) for (let i = rnd(notes.length); i > 0; i--) notes.push(notes.shift() + 12); // (an inversion: low notes up an octave)
    const root = 52 + rnd(12); // (E3 to D♯4)
    const midis = notes.map((s) => root + s);
    cq = { type: ty, midis: midis.sort((a, b) => a - b), picked: new Set(), heard: false, checked: null, shown: false, done: false, tries: 0 };
    if (CN.bass) cq.picked.add(cq.midis[0]);
  }
  const cnPlay = () => { if (!cq || (CN.once && cq.heard)) return; cq.heard = true; sched([{ t: 0, midis: cq.midis, dur: 1.6 }]); };
  const same = (a, b) => (CN.anyOct ? pcOf(a) === pcOf(b) : a === b);
  function cnCheck() {
    if (!cq || cq.done) return;
    const picked = [...cq.picked];
    const good = picked.filter((m) => cq.midis.some((x) => same(m, x)));
    const found = cq.midis.filter((x) => picked.some((m) => same(m, x)));
    const right = found.length === cq.midis.length && good.length === picked.length && (CN.anyOct || picked.length === cq.midis.length);
    cq.tries++;
    cq.checked = { good: new Set(good), found: found.length };
    if (right) { cq.done = true; if (cq.tries === 1) scoreRight(cst); }
    else if (cq.tries === 1) scoreWrong(cst);
    T.render();
  }
  function renderCN() {
    if (!cq) newCN();
    const toggles = CN_TYPES.map((c) => `<button data-cntype="${c[0]}" class="${CN.types.includes(c[0]) ? 'on' : ''}">${esc(c[1])}</button>`).join('');
    const marks = new Map();
    if (cq) {
      for (const m of cq.picked) marks.set(m, cq.checked ? (cq.checked.good.has(m) ? 'good' : 'bad') : 'sel');
      if (CN.bass && cq.picked.has(cq.midis[0]) && !cq.checked) marks.set(cq.midis[0], 'given');
      if (cq.shown) for (const m of cq.midis) if (!cq.picked.has(m)) marks.set(m, 'miss');
    }
    const rootPc = cq ? pcOf(cq.midis.find((m) => cq.type[2].every((iv) => cq.midis.some((x) => pcOf(x - m) === iv))) ?? cq.midis[0]) : 0;
    const fl = flatKey(rootPc) || (cq && cq.type[2][1] === 3 && [0, 2, 5, 7].includes(rootPc));
    const ans = cq ? `${esc(cq.type[1].toLowerCase())} chord: ${cq.midis.map((m) => noteName(m, fl)).join(' ')}` : '';
    let msg = '<span class="th-dim">Press play, then click the notes you hear</span>';
    if (cq && cq.heard) msg = `<span class="th-dim">Click the notes you hear (${cq.midis.length} of them), then Check</span>`;
    if (cq && cq.checked && !cq.done && !cq.shown) msg = `<span class="bad">${cq.checked.found} of ${cq.midis.length} notes right${cq.checked.good.size < cq.picked.size ? ', and some that aren\'t in it (red)' : ''}.</span> Change them and check again${CN.once ? ', or skip it' : ''}.`;
    if (cq && cq.done) msg = `<span class="good">✓ ${cq.tries === 1 ? 'Yes!' : 'Got it.'} A ${ans}</span>`;
    if (cq && cq.shown) msg = `<span class="bad">It was a ${ans}</span> <span class="th-dim">(green outline: the ones you missed)</span>`;
    return `<div class="th-explain th-narrow"><h3>Chord notes</h3>
        <p>A chord plays: find its notes. Click them on the keys (each click plays the key, so you can compare), or play them on a MIDI keyboard or the computer keys, then press Check. Listen for the top note first (it's the easiest to pick out), then the bottom one, then fill in the middle.</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Chords</span><div class="th-chips">${toggles}</div></div>
      <div class="th-bar">${check('cnbass', CN.bass, 'Give me the bottom note', 'The lowest note is marked for you: find the rest')}${check('cninv', CN.inv, 'Inversions', 'The chord\'s notes in another order: not always the root at the bottom')}${check('cnany', CN.anyOct, 'Any octave counts', 'Off: the exact keys. On: the right notes in any octave')}${onceBox(CN.once)}</div>
      ${!cq ? '<p class="th-note">Pick at least one kind of chord.</p>' : `
      <div class="th-ear">
        <div class="th-ear-top">${playBtn(cq, CN.once)}
          <div class="th-ear-msg">${msg}</div>
          ${cq.done || cq.shown ? '<button class="th-play" data-xnext="1">Next →</button>' : ''}
        </div>
        ${keyboard(CN_LO, CN_HI, marks)}
        <div class="th-read-btns">${cq.done || cq.shown ? `<button data-cnyours="1">Hear yours</button><button data-cnans="1">Hear the chord</button>` : `<button data-cncheck="1" ${cq.heard && cq.picked.size ? '' : 'disabled'}>Check</button><button data-cnyours="1" ${cq.picked.size ? '' : 'disabled'}>Hear yours</button><button data-cnclear="1">Clear</button><button data-xskip="1">${CN.once ? 'Skip' : 'Show me'}</button>`}</div>
        ${stats(cst)}
      </div>`}`;
  }
  function cnToggle(m, sound) {
    if (!cq || cq.done || cq.shown) { if (sound) one(m); return; }
    if (CN.bass && m === cq.midis[0] && cq.picked.has(m)) { if (sound) one(m); return; } // (the given note stays)
    if (cq.picked.has(m)) cq.picked.delete(m); else cq.picked.add(m);
    cq.checked = null;
    if (sound) one(m);
    T.render();
  }
  T.addTab('chordnotes', {
    render: renderCN,
    pianoKeys: true,
    micTargets: () => (cq && cq.heard && !cq.done && !cq.shown ? cq.midis.filter((m) => !cq.picked.has(m)) : []),
    onNote(midi, source) { if (micQuiet(source) || micRepeat(midi, source)) return; cnToggle(midi, false); },
    leave() { L.stopSound(); },
    key(e) {
      if (e.code === 'Space') { cnPlay(); T.render(); return true; }
      if (e.code === 'Enter') { if (cq && (cq.done || cq.shown)) { newCN(); cnPlay(); T.render(); } else cnCheck(); return true; }
      return false;
    },
    click(e, t) {
      const k = kbKey(e);
      if (k != null) { cnToggle(k, true); return true; }
      if (!t) return false;
      const d = t.dataset;
      if (d.cntype) { const v = d.cntype; CN.types = CN.types.includes(v) ? CN.types.filter((x) => x !== v) : CN.types.concat(v); store('earCN', CN); newCN(); T.render(); return true; }
      if (d.xplay) { cnPlay(); T.render(); return true; }
      if (d.xnext) { newCN(); cnPlay(); T.render(); return true; }
      if (d.cncheck) { cnCheck(); return true; }
      if (d.cnclear) { cq.picked.clear(); if (CN.bass) cq.picked.add(cq.midis[0]); cq.checked = null; T.render(); return true; }
      if (d.cnyours) { sched([{ t: 0, midis: [...cq.picked], dur: 1.4 }]); return true; }
      if (d.cnans) { sched([{ t: 0, midis: cq.midis, dur: 1.6 }]); return true; }
      if (d.xskip) { if (!cq.shown && !cq.tries) scoreWrong(cst); cq.shown = true; cq.checked = { good: new Set([...cq.picked].filter((m) => cq.midis.some((x) => same(m, x)))), found: 0 }; T.render(); sched([{ t: 0, midis: cq.midis, dur: 1.6 }]); return true; }
      return false;
    },
    after(body) {
      const bind = (attr, k, fresh) => { const b = body.querySelector(`[data-${attr}]`); if (b) b.onchange = () => { CN[k] = b.checked; store('earCN', CN); if (fresh) newCN(); T.render(); }; };
      bind('cnbass', 'bass', true); bind('cninv', 'inv', true); bind('cnany', 'anyOct', false); bind('xonce', 'once', false);
    },
  });

  // ================================================================ Chord progressions
  const RN = [['I', 0, [0, 4, 7]], ['ii', 2, [0, 3, 7]], ['iii', 4, [0, 3, 7]], ['IV', 5, [0, 4, 7]], ['V', 7, [0, 4, 7]], ['vi', 9, [0, 3, 7]], ['vii°', 11, [0, 3, 6]]];
  const PSETS = { basic: ['I', 'IV', 'V'], pop: ['I', 'IV', 'V', 'vi'], all: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'] };
  const FAMOUS = [['I', 'V', 'vi', 'IV'], ['I', 'vi', 'IV', 'V'], ['I', 'IV', 'V', 'I'], ['I', 'IV', 'vi', 'V'], ['I', 'V', 'IV', 'V'], ['I', 'vi', 'ii', 'V'], ['I', 'iii', 'IV', 'V'], ['I', 'ii', 'IV', 'V']];
  const PG = Object.assign({ set: 'pop', len: 4, keyC: false, once: false }, store('earProg') || {});
  const pst = newStats('earProgBest');
  let pq = null;
  // close chords that move as little as they can from one to the next, with the root in the bass
  function voice(tonic, names) {
    let prev = null;
    return names.map((n) => {
      const [, deg, iv] = RN.find((r) => r[0] === n);
      const root = tonic + deg;
      const pcs = iv.map((s) => pcOf(root + s));
      let best = null;
      for (let inv = 0; inv < 3; inv++) for (const base of [52, 55, 58, 61]) {
        const order = pcs.slice(inv).concat(pcs.slice(0, inv));
        const v = [];
        let m = base + pcOf(order[0] - base);
        for (const pc of order) { while (pcOf(m) !== pc) m++; v.push(m); m++; }
        if (v[0] < 53 || v[2] > 74) continue;
        const cost = prev ? v.reduce((a, x, i) => a + Math.abs(x - prev[i]), 0) : Math.abs(v[0] - 60);
        if (!best || cost < best.cost) best = { v, cost };
      }
      prev = best.v;
      let bass = root - 24; while (bass < 38) bass += 12; while (bass > 49) bass -= 12;
      return { bass, upper: best.v };
    });
  }
  function newProg() {
    const set = PSETS[PG.set];
    let names = null;
    const famous = FAMOUS.filter((f) => f.slice(0, PG.len).every((n) => set.includes(n)));
    if (PG.len === 4 && famous.length && Math.random() < 0.5) names = pick(famous).slice();
    else {
      names = ['I'];
      while (names.length < PG.len) { let n; do n = pick(set); while (n === names[names.length - 1]); names.push(n); }
    }
    const tonic = tonicIn(PG.keyC);
    pq = { tonic, names, chords: voice(tonic, names), slots: ['I'].concat(Array(PG.len - 1).fill(null)), heard: false, checked: null, done: false, shown: false, tries: 0 };
  }
  function progPlay(bassOnly) {
    if (!pq || (PG.once && pq.heard)) return;
    pq.heard = true;
    sched(pq.chords.map((c, i) => ({ t: i * 1.0, midis: bassOnly ? [c.bass] : [c.bass].concat(c.upper), dur: 0.92 })));
  }
  function progCheck() {
    if (!pq || pq.done || pq.slots.some((s) => !s)) return;
    pq.tries++;
    pq.checked = pq.slots.map((s, i) => s === pq.names[i]);
    if (pq.checked.every(Boolean)) { pq.done = true; if (pq.tries === 1) scoreRight(pst); }
    else if (pq.tries === 1) scoreWrong(pst);
    T.render();
  }
  function renderProg() {
    if (!pq) newProg();
    const set = PSETS[PG.set];
    const slot = (s, i) => {
      const st = pq.shown ? (s === pq.names[i] ? 'good' : 'bad') : pq.checked ? (pq.checked[i] ? 'good' : 'bad') : '';
      const label = pq.shown && s !== pq.names[i] ? `${s ? `<s>${esc(s)}</s> ` : ''}${esc(pq.names[i])}` : s ? esc(s) : '?';
      return `<button class="th-slot ${st} ${i === 0 ? 'fixed' : ''}" data-pslot="${i}" ${i === 0 ? 'title="It always starts on I, the home chord"' : ''}>${label}</button>`;
    };
    let msg = pq.heard ? '<span class="th-dim">Fill in the chords: click a number below for each one</span>' : '<span class="th-dim">Press play: it starts on I, the home chord</span>';
    if (pq.checked && !pq.done && !pq.shown) msg = `<span class="bad">${pq.checked.filter(Boolean).length} of ${pq.names.length} right (red: not that one).</span> Change them and check again${PG.once ? ', or skip it' : ''}.`;
    if (pq.done) msg = `<span class="good">✓ ${pq.tries === 1 ? 'Yes!' : 'Got it.'} ${pq.names.join(' – ')} in ${esc(KEYN[pcOf(pq.tonic)])} major</span>`;
    if (pq.shown) msg = `<span class="bad">It was ${pq.names.join(' – ')}</span> in ${esc(KEYN[pcOf(pq.tonic)])} major`;
    const fin = pq.done || pq.shown;
    return `<div class="th-explain th-narrow"><h3>Chord progressions</h3>
        <p>A few chords play in a key, starting on I (home). Name the others by number: this is how players hear a song's chords after one listen, since most songs use the same few. Follow the bass: it usually moves to the chord's own name. Major chords are capitals (I, IV, V), minor ones small (ii, iii, vi).</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Chords</span><div class="th-seg">${chip('pset', 'basic', PG.set, 'I IV V')}${chip('pset', 'pop', PG.set, '+ vi', 'The four chords of most pop songs')}${chip('pset', 'all', PG.set, 'All 7')}</div>
        <span class="th-dim th-lbl">Length</span><div class="th-seg">${chip('plen', '3', String(PG.len), '3')}${chip('plen', '4', String(PG.len), '4')}</div>
        <span class="th-dim th-lbl">Key</span><div class="th-seg">${chip('pkey', 'c', PG.keyC ? 'c' : 'any', 'C major')}${chip('pkey', 'any', PG.keyC ? 'c' : 'any', 'Any key')}</div>${onceBox(PG.once)}</div>
      <div class="th-ear">
        <div class="th-ear-top">${playBtn(pq, PG.once)}${!PG.once && !fin ? '<button data-pbass="1" title="Only the bass notes: follow where it goes">Just the bass</button>' : ''}
          <div class="th-ear-msg">${msg}</div>
          ${fin ? '<button class="th-play" data-xnext="1">Next →</button>' : ''}
        </div>
        <div class="th-slots">${pq.slots.map(slot).join('<span class="th-dash">–</span>')}</div>
        <div class="th-answers th-rn">${set.map((n) => `<button class="th-ans" data-prn="${n}">${n}</button>`).join('')}</div>
        <div class="th-read-btns">${fin ? '<button data-pans="1">Hear it again</button>' : `<button data-pcheck="1" ${pq.heard && pq.slots.every(Boolean) ? '' : 'disabled'}>Check</button><button data-pclear="1">Clear</button><button data-xskip="1">${PG.once ? 'Skip' : 'Show me'}</button>`}</div>
        ${stats(pst)}
      </div>`;
  }
  T.addTab('progs', {
    render: renderProg,
    leave() { L.stopSound(); },
    key(e) {
      if (e.code === 'Space') { progPlay(false); T.render(); return true; }
      if (e.code === 'Enter') { if (pq && (pq.done || pq.shown)) { newProg(); progPlay(false); T.render(); } else progCheck(); return true; }
      return false;
    },
    click(e, t) {
      if (!t) return false;
      const d = t.dataset;
      if (d.pset) { PG.set = d.pset; store('earProg', PG); newProg(); T.render(); return true; }
      if (d.plen) { PG.len = +d.plen; store('earProg', PG); newProg(); T.render(); return true; }
      if (d.pkey) { PG.keyC = d.pkey === 'c'; store('earProg', PG); newProg(); T.render(); return true; }
      if (d.xplay) { progPlay(false); T.render(); return true; }
      if (d.pbass) { progPlay(true); T.render(); return true; }
      if (d.xnext) { newProg(); progPlay(false); T.render(); return true; }
      if (d.pans) { sched(pq.chords.map((c, i) => ({ t: i * 1.0, midis: [c.bass].concat(c.upper), dur: 0.92 }))); return true; }
      if (pq.done || pq.shown) {
        // (afterwards: a chord's number plays that chord in this key)
        if (d.prn) { const c = voice(pq.tonic, [d.prn])[0]; sched([{ t: 0, midis: [c.bass].concat(c.upper), dur: 1 }]); return true; }
        if (d.pslot) { const c = pq.chords[+d.pslot]; sched([{ t: 0, midis: [c.bass].concat(c.upper), dur: 1 }]); return true; }
        return false;
      }
      if (d.prn) { const i = pq.slots.indexOf(null); if (i > 0) { pq.slots[i] = d.prn; pq.checked = null; T.render(); } return true; }
      if (d.pslot) { const i = +d.pslot; if (i > 0) { pq.slots[i] = null; pq.checked = null; T.render(); } return true; }
      if (d.pcheck) { progCheck(); return true; }
      if (d.pclear) { pq.slots = ['I'].concat(Array(pq.names.length - 1).fill(null)); pq.checked = null; T.render(); return true; }
      if (d.xskip) { if (!pq.tries) scoreWrong(pst); pq.shown = true; T.render(); return true; }
      return false;
    },
    after(body) { const o = body.querySelector('[data-xonce]'); if (o) o.onchange = () => { PG.once = o.checked; store('earProg', PG); T.render(); }; },
  });

  // ================================================================ Play it back
  const PB_LO = 48, PB_HI = 83;
  const PB = Object.assign({ len: 4, keyC: true, chord: true, strict: false, once: false }, store('earPB') || {});
  const bst = newStats('earPBBest');
  let bq = null, wrongFlash = null, wrongTimer = 0;
  function newPB() {
    const tonic = tonicIn(PB.keyC);
    // mostly steps, a few small leaps, from 1, 3 or 5, inside the octave and a bit
    let idx = pick([0, 2, 4]);
    const degs = [idx];
    while (degs.length < PB.len) {
      const r = Math.random();
      const size = r < 0.62 ? 1 : r < 0.88 ? 2 : pick([3, 4]);
      let next = idx + (Math.random() < 0.5 ? -size : size);
      if (next < -2 || next > 9) next = idx - (next - idx);
      if (next === idx) continue;
      idx = next;
      degs.push(idx);
    }
    const midis = degs.map((d) => tonic + Math.floor(d / 7) * 12 + MAJ[((d % 7) + 7) % 7]);
    bq = { tonic, midis, pos: 0, heard: false, misses: 0, done: false, shown: false };
    wrongFlash = null;
  }
  function pbEvents(withChord) {
    const ev = [];
    let at = 0;
    if (withChord) { ev.push({ t: 0, midis: [bq.tonic - 12, bq.tonic, bq.tonic + 4, bq.tonic + 7], dur: 0.9, vel: 62 }); at = 1.3; }
    bq.midis.forEach((m, i) => ev.push({ t: at + i * 0.55, midis: [m], dur: 0.5, vel: 90 }));
    return ev;
  }
  function pbPlay() { if (!bq || (PB.once && bq.heard)) return; bq.heard = true; sched(pbEvents(PB.chord)); }
  const pbSame = (a, b) => (PB.strict ? a === b : pcOf(a) === pcOf(b));
  function pbNote(midi, source) {
    if (!bq || bq.done || bq.shown || micQuiet(source) || micRepeat(midi, source)) return;
    if (!bq.heard) return;
    if (pbSame(midi, bq.midis[bq.pos])) {
      bq.pos++;
      if (bq.pos === bq.midis.length) { bq.done = true; if (!bq.misses) scoreRight(bst); else scoreWrong(bst); }
    } else {
      bq.misses++;
      wrongFlash = midi;
      clearTimeout(wrongTimer);
      wrongTimer = setTimeout(() => { wrongFlash = null; if (T.isOpen && T.tab === 'playback') T.render(); }, 700);
    }
    T.render();
  }
  function renderPB() {
    if (!bq) newPB();
    const marks = new Map();
    const show = bq.done || bq.shown;
    if (show) for (const m of bq.midis) marks.set(m, bq.shown ? 'miss' : 'good');
    else { for (let i = 0; i < bq.pos; i++) marks.set(bq.midis[i], 'good'); }
    if (wrongFlash != null) marks.set(wrongFlash, 'bad');
    const dots = bq.midis.map((m, i) => `<span class="th-pbdot ${i < bq.pos || bq.done ? 'on' : ''} ${bq.shown && i >= bq.pos ? 'miss' : ''}">${show ? esc(noteName(m, flatKey(pcOf(bq.tonic))).replace(/-?\d+$/, '')) : ''}</span>`).join('');
    const mic = P.Input && P.Input.mic && P.Input.mic.on;
    let msg = bq.heard ? `<span class="th-dim">Play it back: note ${bq.pos + 1} of ${bq.midis.length}</span>` : '<span class="th-dim">Press play, listen, then play it back</span>';
    if (wrongFlash != null) msg = `<span class="bad">Not that one (${esc(noteName(wrongFlash))}).</span> <span class="th-dim">Still note ${bq.pos + 1}.</span>`;
    if (bq.done) msg = bq.misses ? `<span class="good">✓ Got it</span> <span class="th-dim">with ${bq.misses} wrong note${bq.misses > 1 ? 's' : ''} on the way</span>` : '<span class="good">✓ Yes, all of it!</span>';
    if (bq.shown) msg = '<span class="bad">This was the tune</span> <span class="th-dim">(the outlined keys)</span>';
    return `<div class="th-explain th-narrow"><h3>Play it back</h3>
        <p>A short tune plays: play it back. Use your piano with the microphone on, a MIDI keyboard, the computer keys (A is C, W is C♯, S is D…), or click the keys below. It waits on each note until you find it. This is the skill closest to playing songs by ear: hearing a line and finding it on the keys.</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Notes</span><div class="th-seg">${[3, 4, 5, 6].map((n) => chip('pblen', String(n), String(PB.len), String(n))).join('')}</div>
        <span class="th-dim th-lbl">Key</span><div class="th-seg">${chip('pbkey', 'c', PB.keyC ? 'c' : 'any', 'C major')}${chip('pbkey', 'any', PB.keyC ? 'c' : 'any', 'Any key')}</div>
        ${check('pbchord', PB.chord, 'Play the key\'s chord first', 'The home chord before the tune, so you know where you are')}${check('pbstrict', PB.strict, 'Right octave too', 'Off: the right note in any octave counts')}${onceBox(PB.once)}</div>
      ${mic ? '' : '<div class="th-note">🎤 The microphone is off. <button data-micon="1">Turn it on</button> to play back on your piano (a MIDI keyboard, the computer keys or the keys below work either way).</div>'}
      <div class="th-ear">
        <div class="th-ear-top">${playBtn(bq, PB.once)}
          <div class="th-ear-msg">${msg}</div>
          ${show ? '<button class="th-play" data-xnext="1">Next →</button>' : ''}
        </div>
        <div class="th-pbdots">${dots}</div>
        ${keyboard(PB_LO, PB_HI, marks)}
        <div class="th-read-btns">${show ? '<button data-pbans="1">Hear it again</button>' : `<button data-pbredo="1" ${bq.pos ? '' : 'disabled'}>Start over</button><button data-xskip="1">${PB.once ? 'Skip' : 'Show me'}</button>`}</div>
        ${stats(bst)}
      </div>
      <h4 class="th-h">Tips</h4>
      <ul class="th-list"><li>Sing it back first. If you can sing it, finding it is just matching your voice to the keys.</li>
        <li>Find the first note against the key's chord, then think in steps: up one, down two, same again...</li>
        <li>Start with 3 notes in C major. Turn on <b>Any key</b> once it's easy, so you learn shapes, not memorized keys.</li></ul>`;
  }
  T.addTab('playback', {
    render: renderPB,
    pianoKeys: true,
    micTargets: () => (bq && bq.heard && !bq.done && !bq.shown ? [bq.midis[bq.pos]] : []),
    onNote: pbNote,
    leave() { L.stopSound(); clearTimeout(wrongTimer); wrongFlash = null; },
    key(e) {
      if (e.code === 'Space') { pbPlay(); T.render(); return true; }
      if (e.code === 'Enter' && bq && (bq.done || bq.shown)) { newPB(); pbPlay(); T.render(); return true; }
      return false;
    },
    click(e, t) {
      const k = kbKey(e);
      if (k != null) { one(k); pbNote(k, 'click'); return true; }
      if (!t) return false;
      const d = t.dataset;
      if (d.pblen) { PB.len = +d.pblen; store('earPB', PB); newPB(); T.render(); return true; }
      if (d.pbkey) { PB.keyC = d.pbkey === 'c'; store('earPB', PB); newPB(); T.render(); return true; }
      if (d.xplay) { pbPlay(); T.render(); return true; }
      if (d.xnext) { newPB(); pbPlay(); T.render(); return true; }
      if (d.pbredo) { bq.pos = 0; T.render(); return true; }
      if (d.pbans) { sched(pbEvents(false)); return true; }
      if (d.xskip) { if (!bq.shown) scoreWrong(bst); bq.shown = true; T.render(); sched(pbEvents(false)); return true; }
      if (d.micon) { $('micBtn').click(); setTimeout(() => T.isOpen && T.tab === 'playback' && T.render(), 800); return true; }
      return false;
    },
    after(body) {
      const bind = (attr, k) => { const b = body.querySelector(`[data-${attr}]`); if (b) b.onchange = () => { PB[k] = b.checked; store('earPB', PB); T.render(); }; };
      bind('pbchord', 'chord'); bind('pbstrict', 'strict'); bind('xonce', 'once');
    },
  });
})();
