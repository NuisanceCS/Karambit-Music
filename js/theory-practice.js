// Music theory practice: note reading (a note on the staff; play it on your piano or click it) and ear training
// (hear an interval or chord, name it).
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const T = P.Theory, L = T.lib;
  const { esc } = L;
  const $ = (id) => document.getElementById(id);
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('keyfall.' + k) || 'null'); localStorage.setItem('keyfall.' + k, JSON.stringify(v)); } catch (e) { return null; } };
  const NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const PC_NAMES = ['C', 'C♯/D♭', 'D', 'D♯/E♭', 'E', 'F', 'F♯/G♭', 'G', 'G♯/A♭', 'A', 'A♯/B♭', 'B'];
  const chip = (attr, v, cur, label, title = '') => `<button data-${attr}="${v}" class="${v === cur ? 'on' : ''}"${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;

  // ================================================================ Note reading
  // Notes are counted in letter steps: C4 (middle C) = 28. Bottom line of the treble staff is E4 (30), of the bass staff G2 (18).
  const CLEFS = {
    treble: { bottom: 30, staff: [29, 39], ledger: [26, 42], glyph: '𝄞' },
    bass: { bottom: 18, staff: [17, 27], ledger: [14, 30], glyph: '𝄢' },
  };
  const NR = Object.assign({ clef: 'treble', range: 'staff', acc: false, strict: false }, store('reading') || {});
  let q = null, lock = false, flash = null, lastHeard = 0, flashTimer = null;
  const stats = { right: 0, wrong: 0, streak: 0, best: store('readingBest') || 0, times: [] };

  const midiOf = (idx, acc) => 12 * (Math.floor(idx / 7) + 1) + L.NAT[idx % 7] + acc;
  const nameOfQ = (idx, acc) => NAMES[idx % 7] + L.ACC[acc] + Math.floor(idx / 7);
  const plainName = (m) => PC_NAMES[m % 12].split('/')[0] + (Math.floor(m / 12) - 1);

  function newQuestion() {
    const clef = NR.clef === 'both' ? (Math.random() < 0.5 ? 'treble' : 'bass') : NR.clef;
    const [lo, hi] = CLEFS[clef][NR.range === 'ledger' ? 'ledger' : 'staff'];
    let idx, acc, tries = 0;
    do {
      idx = lo + Math.floor(Math.random() * (hi - lo + 1));
      acc = 0;
      if (NR.acc && Math.random() < 0.45) {
        acc = Math.random() < 0.5 ? 1 : -1;
        const l = NAMES[idx % 7];
        if ((acc === 1 && (l === 'E' || l === 'B')) || (acc === -1 && (l === 'C' || l === 'F'))) acc = -acc; // no E♯, B♯, C♭, F♭
      }
    } while (q && q.idx === idx && q.acc === acc && q.clef === clef && ++tries < 20);
    q = { clef, idx, acc, midi: midiOf(idx, acc), at: performance.now() };
    lock = false;
  }

  function staffSvg() {
    const W = 320, H = 196, sp = 12, bottomY = 124;
    const c = CLEFS[q.clef];
    const pos = q.idx - c.bottom; // 0 = bottom line, 8 = top line
    const y = (p) => bottomY - p * (sp / 2);
    const nx = 196;
    let s = `<svg class="th-staff" viewBox="0 0 ${W} ${H}" role="img" aria-label="A note on the ${q.clef} staff">`;
    for (let i = 0; i < 5; i++) s += `<line x1="16" x2="${W - 16}" y1="${y(i * 2)}" y2="${y(i * 2)}" class="line"/>`;
    s += `<line x1="16" x2="16" y1="${y(8)}" y2="${y(0)}" class="line"/><line x1="${W - 16}" x2="${W - 16}" y1="${y(8)}" y2="${y(0)}" class="line"/>`;
    s += q.clef === 'treble'
      ? `<text x="22" y="${y(0) + 17}" class="clef treble">𝄞</text>`
      : `<text x="24" y="${y(0) - 8}" class="clef bass">𝄢</text>`;
    for (let p = -2; p >= pos; p -= 2) s += `<line x1="${nx - 15}" x2="${nx + 15}" y1="${y(p)}" y2="${y(p)}" class="line"/>`;
    for (let p = 10; p <= pos; p += 2) s += `<line x1="${nx - 15}" x2="${nx + 15}" y1="${y(p)}" y2="${y(p)}" class="line"/>`;
    const ny = y(pos);
    const cls = flash ? flash.kind : '';
    if (q.acc) s += `<text x="${nx - 24}" y="${ny + 7}" class="acc ${cls}">${q.acc > 0 ? '♯' : '♭'}</text>`;
    s += `<ellipse cx="${nx}" cy="${ny}" rx="7.6" ry="5.6" transform="rotate(-20 ${nx} ${ny})" class="head ${cls}"/>`;
    const up = pos < 4; // stem up for notes below the middle line
    s += up ? `<line x1="${nx + 7}" x2="${nx + 7}" y1="${ny - 1}" y2="${ny - 40}" class="stem ${cls}"/>` : `<line x1="${nx - 7}" x2="${nx - 7}" y1="${ny + 1}" y2="${ny + 40}" class="stem ${cls}"/>`;
    return s + '</svg>';
  }

  function clickKeys() {
    // one octave, C to B, for answering without a piano
    const whites = [0, 2, 4, 5, 7, 9, 11], blacks = [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]];
    const W = 40, H = 120;
    let s = `<svg class="th-clickkeys" viewBox="0 0 ${7 * W + 1} ${H + 1}" aria-label="Click the key">`;
    whites.forEach((pc, i) => { s += `<g data-pc="${pc}" class="wk"><rect x="${i * W + 0.5}" y="0.5" width="${W - 1}" height="${H}" rx="3"/><text x="${i * W + W / 2}" y="${H - 10}">${NAMES[i]}</text></g>`; });
    blacks.forEach(([pc, i]) => { s += `<g data-pc="${pc}" class="bk"><rect x="${i * W - 12}" y="0.5" width="24" height="${H * 0.6}" rx="2"/></g>`; });
    return s + '</svg>';
  }

  function renderReading() {
    if (!q) newQuestion();
    const mic = P.Input.mic.on;
    const avg = stats.times.length ? (stats.times.reduce((a, b) => a + b, 0) / stats.times.length / 1000).toFixed(1) + ' s' : '–';
    return `<div class="th-explain th-narrow"><h3>Note reading</h3>
        <p>${P.TheoryGuitar && P.TheoryGuitar.on()
          ? 'A note appears on the staff: play it on your guitar with the microphone on, or click the keys below. (Guitar music is written an octave higher than it sounds, so any octave counts unless you tick "Right octave too".) To learn where the notes are on the neck, try <a href="#" data-go="gfind">Find the note</a>.'
          : 'A note appears on the staff: play it. Use your piano with the microphone on, a MIDI keyboard, the computer keys (A is C, W is C♯, S is D…), or click the keys below.'}</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Clef</span><div class="th-seg">${chip('nrclef', 'treble', NR.clef, 'Treble 𝄞')}${chip('nrclef', 'bass', NR.clef, 'Bass 𝄢')}${chip('nrclef', 'both', NR.clef, 'Both')}</div>
        <span class="th-dim th-lbl">Notes</span><div class="th-seg">${chip('nrrange', 'staff', NR.range, 'On the staff')}${chip('nrrange', 'ledger', NR.range, 'Add ledger lines', 'The notes above and below the staff, on their own little lines')}</div>
        <label class="th-check"><input type="checkbox" data-nropt="acc" ${NR.acc ? 'checked' : ''}> Sharps &amp; flats</label>
        <label class="th-check" title="Off: any C counts for a C. On: it must be the C written."><input type="checkbox" data-nropt="strict" ${NR.strict ? 'checked' : ''}> Right octave too</label></div>
      ${mic ? '' : '<div class="th-note">🎤 The microphone is off. <button data-micon="1">Turn it on</button> to answer on your piano (a MIDI keyboard or the computer keys work either way).</div>'}
      <div class="th-read">
        <div class="th-read-card ${flash ? flash.kind : ''}">
          ${staffSvg()}
          <div class="th-read-msg">${flash ? flash.html : '<span class="th-dim">Which note is this?</span>'}</div>
        </div>
        <div class="th-read-side">
          <div class="th-stats">
            <div><b>${stats.right}</b><span>right</span></div><div><b>${stats.wrong}</b><span>wrong</span></div>
            <div><b>${stats.streak}</b><span>in a row</span></div><div><b>${stats.best}</b><span>best run</span></div><div><b>${avg}</b><span>avg. time</span></div>
          </div>
          ${clickKeys()}
          <div class="th-read-btns"><button data-nrskip="1">Skip</button><button data-nrshow="1">Show me</button></div>
        </div>
      </div>
      <h4 class="th-h">Tips for remembering</h4>
      <ul class="th-list">
        <li><b>Treble lines</b> (bottom to top): E G B D F, "Every Good Boy Does Fine". <b>Spaces</b>: F A C E, spells FACE.</li>
        <li><b>Bass lines</b>: G B D F A, "Good Boys Do Fine Always". <b>Spaces</b>: A C E G, "All Cows Eat Grass".</li>
        <li><b>Landmarks</b>: middle C sits on one ledger line between the two staves. The treble clef curls round G; the bass clef's dots surround F. Read nearby notes by counting up or down from these.</li>
      </ul>`;
  }

  function setFlash(kind, html, ms) {
    flash = { kind, html };
    clearTimeout(flashTimer);
    if (ms) flashTimer = setTimeout(() => { flash = null; if (T.tab === 'reading' && T.isOpen) T.render(); }, ms);
    T.render();
  }

  function answer(midi, source) {
    if (!q || lock) return;
    const now = performance.now();
    if ((source === 'mic' || source === 'mic-any') && now - q.at < 250) return; // the last note still ringing
    const right = NR.strict ? midi === q.midi : (midi - q.midi) % 12 === 0;
    const written = nameOfQ(q.idx, q.acc);
    if (right) {
      stats.right++;
      stats.streak++;
      stats.times.push(now - q.at);
      if (stats.times.length > 20) stats.times.shift();
      if (stats.streak > stats.best) { stats.best = stats.streak; store('readingBest', stats.best); }
      const octave = midi !== q.midi ? ` <span class="th-dim">(right note; the written one is ${esc(written)}${midi > q.midi ? ', lower' : ', higher'} than you played)</span>` : '';
      lock = true;
      setFlash('good', `✓ <b>${esc(written)}</b>${q.midi === 60 ? ' (middle C)' : ''}${octave}`);
      setTimeout(() => { flash = null; newQuestion(); if (T.tab === 'reading' && T.isOpen) T.render(); }, octave ? 1600 : 750);
    } else {
      if (now - lastHeard < 300 && (source === 'mic' || source === 'mic-any')) return;
      lastHeard = now;
      stats.wrong++;
      stats.streak = 0;
      setFlash('bad', `✗ That was ${esc(plainName(midi))}. Try again.`, 1400);
    }
  }

  T.addTab('reading', {
    render: renderReading,
    pianoKeys: true,
    micTargets: () => (q && !lock ? [q.midi] : []),
    onNote: (midi, source) => answer(midi, source),
    leave() { clearTimeout(flashTimer); flash = null; },
    click(e, t) {
      const key = e.target.closest('[data-pc]');
      if (key && q) {
        const pc = +key.dataset.pc;
        let midi = q.midi - (q.midi % 12) + pc; // that key in the octave nearest the written note
        if (midi - q.midi > 6) midi -= 12;
        if (q.midi - midi > 6) midi += 12;
        P.Synth.play(midi, 0.6, 80);
        answer(midi, 'click');
        return true;
      }
      if (!t) return false;
      if (t.dataset.nrclef) { NR.clef = t.dataset.nrclef; store('reading', NR); newQuestion(); flash = null; T.render(); return true; }
      if (t.dataset.nrrange) { NR.range = t.dataset.nrrange; store('reading', NR); newQuestion(); flash = null; T.render(); return true; }
      if (t.dataset.nrskip) { stats.streak = 0; flash = null; newQuestion(); T.render(); return true; }
      if (t.dataset.nrshow) { stats.streak = 0; P.Synth.play(q.midi, 0.9, 80); setFlash('show', `It's <b>${esc(nameOfQ(q.idx, q.acc))}</b>. Play it to carry on.`); return true; }
      if (t.dataset.micon) { $('micBtn').click(); setTimeout(() => T.isOpen && T.tab === 'reading' && T.render(), 800); return true; }
      return false;
    },
    after(body) {
      body.querySelectorAll('[data-nropt]').forEach((box) => {
        box.onchange = () => { NR[box.dataset.nropt] = box.checked; store('reading', NR); if (box.dataset.nropt === 'acc') { newQuestion(); flash = null; } T.render(); };
      });
    },
  });

  // ================================================================ Ear training
  const CHORDS = [
    ['maj', 'Major', [0, 4, 7]], ['min', 'Minor', [0, 3, 7]], ['dim', 'Diminished', [0, 3, 6]], ['aug', 'Augmented', [0, 4, 8]],
    ['sus2', 'Sus2', [0, 2, 7]], ['sus4', 'Sus4', [0, 5, 7]],
    ['dom7', 'Dominant 7th', [0, 4, 7, 10]], ['maj7', 'Major 7th', [0, 4, 7, 11]], ['min7', 'Minor 7th', [0, 3, 7, 10]],
    ['m7b5', 'Half-diminished', [0, 3, 6, 10]], ['dim7', 'Diminished 7th', [0, 3, 6, 9]],
  ];
  const EAR = Object.assign({ kind: 'iv', ivs: [3, 4, 5, 7, 12], dir: 'up', chords: ['maj', 'min'], how: 'block' }, store('ear') || {});
  let eq = null;
  const est = { right: 0, wrong: 0, streak: 0, best: store('earBest') || 0 };
  const IVS = () => T.INTERVALS || [];

  function options() {
    return EAR.kind === 'iv'
      ? IVS().filter((iv) => EAR.ivs.includes(iv[0])).map((iv) => ({ id: String(iv[0]), label: iv[2], short: iv[3] }))
      : CHORDS.filter((c) => EAR.chords.includes(c[0])).map((c) => ({ id: c[0], label: c[1] }));
  }

  function newEar() {
    const opts = options();
    if (opts.length < 2) { eq = null; return; }
    let pick, tries = 0;
    do pick = opts[Math.floor(Math.random() * opts.length)]; while (eq && pick.id === eq.id && ++tries < 6);
    const root = 50 + Math.floor(Math.random() * 14);
    if (EAR.kind === 'iv') {
      const semi = +pick.id;
      const dir = EAR.dir === 'mix' ? ['up', 'down', 'both'][Math.floor(Math.random() * 3)] : EAR.dir;
      eq = { id: pick.id, midis: [root, root + semi], how: dir, picked: null };
    } else {
      const c = CHORDS.find((x) => x[0] === pick.id);
      eq = { id: pick.id, midis: c[2].map((s) => root + s), how: EAR.how, picked: null };
    }
  }

  function playEar(midis, how) {
    L.stopSound();
    const ctx = P.Synth.ensure();
    const t0 = ctx.currentTime + 0.04;
    if (EAR.kind === 'iv') { T.playInterval(midis[0], midis[1], how); return; }
    if (how === 'broken') midis.forEach((m, i) => P.Synth.play(m, 0.5, 78, t0 + i * 0.32));
    else midis.forEach((m) => P.Synth.play(m, 1.6, 78, t0));
  }
  const midisFor = (id) => {
    if (!eq) return [];
    if (EAR.kind === 'iv') return [eq.midis[0], eq.midis[0] + +id];
    const c = CHORDS.find((x) => x[0] === id);
    return c[2].map((s) => eq.midis[0] + s);
  };

  function renderEar() {
    if (!eq) newEar();
    const opts = options();
    const iv = EAR.kind === 'iv';
    const toggles = iv
      ? IVS().map((x) => `<button data-eiv="${x[0]}" class="${EAR.ivs.includes(x[0]) ? 'on' : ''}" title="${esc(x[2])}">${x[3]}</button>`).join('')
      : CHORDS.map((c) => `<button data-ech="${c[0]}" class="${EAR.chords.includes(c[0]) ? 'on' : ''}">${esc(c[1])}</button>`).join('');
    const done = eq && eq.picked != null;
    const btn = (o) => {
      let cls = '';
      if (done && o.id === eq.id) cls = 'good';
      else if (done && o.id === eq.picked) cls = 'bad';
      return `<button class="th-ans ${cls}" data-eans="${o.id}">${esc(o.label)}${o.short ? `<span>${o.short}</span>` : ''}</button>`;
    };
    const right = done && eq.picked === eq.id;
    const answerName = eq ? (opts.find((o) => o.id === eq.id) || {}).label : '';
    return `<div class="th-explain th-narrow"><h3>Ear training</h3>
        <p>Listen, then pick what you heard. Start with a few very different choices and add more as it gets easy. Space plays it again; Enter goes to the next one.</p></div>
      <div class="th-bar"><div class="th-seg">${chip('ekind', 'iv', EAR.kind, 'Intervals')}${chip('ekind', 'ch', EAR.kind, 'Chords')}</div>
        ${iv ? `<span class="th-dim th-lbl">Played</span><div class="th-seg">${chip('edir', 'up', EAR.dir, '↑ Up')}${chip('edir', 'down', EAR.dir, '↓ Down')}${chip('edir', 'both', EAR.dir, 'Together')}${chip('edir', 'mix', EAR.dir, 'Mixed')}</div>`
          : `<span class="th-dim th-lbl">Played</span><div class="th-seg">${chip('ehow', 'block', EAR.how, 'Together')}${chip('ehow', 'broken', EAR.how, 'One note at a time')}</div>`}</div>
      <div class="th-bar"><span class="th-dim th-lbl">Include</span><div class="th-chips">${toggles}</div></div>
      ${opts.length < 2 ? '<p class="th-note">Pick at least two to choose between.</p>' : `
      <div class="th-ear">
        <div class="th-ear-top">
          <button class="th-play th-big" data-eplay="1">▶ Play it ${eq && eq.picked == null && !eq.heard ? '' : 'again'}</button>
          <div class="th-ear-msg">${!done ? '<span class="th-dim">What did you hear?</span>' : right ? `<span class="good">✓ Yes, ${esc(answerName)}!</span>` : `<span class="bad">✗ It was ${esc(answerName)}.</span> <button data-ehear="${eq.picked}">Hear yours</button> <button data-ehear="${eq.id}">Hear the answer</button>`}</div>
          ${done ? '<button class="th-play" data-enext="1">Next →</button>' : ''}
        </div>
        <div class="th-answers">${opts.map(btn).join('')}</div>
        <div class="th-stats"><div><b>${est.right}</b><span>right</span></div><div><b>${est.wrong}</b><span>wrong</span></div><div><b>${est.streak}</b><span>in a row</span></div><div><b>${est.best}</b><span>best run</span></div></div>
      </div>`}`;
  }

  const saveEar = () => store('ear', EAR);
  function nextEar(play = true) { newEar(); T.render(); if (play && eq) { eq.heard = true; playEar(eq.midis, eq.how); } }

  T.addTab('ear', {
    render: renderEar,
    key(e) {
      if (e.code === 'Space') { if (eq) { eq.heard = true; playEar(eq.midis, eq.how); T.render(); } return true; }
      if (e.code === 'Enter' && eq && eq.picked != null) { nextEar(); return true; }
      return false;
    },
    click(e, t) {
      if (!t) return false;
      const d = t.dataset;
      if (d.ekind) { EAR.kind = d.ekind; saveEar(); eq = null; T.render(); return true; }
      if (d.edir) { EAR.dir = d.edir; saveEar(); eq = null; T.render(); return true; }
      if (d.ehow) { EAR.how = d.ehow; saveEar(); if (eq) eq.how = d.ehow; T.render(); return true; }
      if (d.eiv) { const v = +d.eiv; EAR.ivs = EAR.ivs.includes(v) ? EAR.ivs.filter((x) => x !== v) : EAR.ivs.concat(v); saveEar(); eq = null; T.render(); return true; }
      if (d.ech) { const v = d.ech; EAR.chords = EAR.chords.includes(v) ? EAR.chords.filter((x) => x !== v) : EAR.chords.concat(v); saveEar(); eq = null; T.render(); return true; }
      if (d.eplay) { if (eq) { eq.heard = true; playEar(eq.midis, eq.how); T.render(); } return true; }
      if (d.enext) { nextEar(); return true; }
      if (d.ehear) { playEar(midisFor(d.ehear), eq.how); return true; }
      if (d.eans && eq) {
        if (eq.picked != null) { playEar(midisFor(d.eans), eq.how); return true; } // after answering: compare by ear
        if (!eq.heard) { eq.heard = true; playEar(eq.midis, eq.how); T.render(); return true; } // haven't heard it yet
        eq.picked = d.eans;
        if (eq.picked === eq.id) {
          est.right++; est.streak++;
          if (est.streak > est.best) { est.best = est.streak; store('earBest', est.best); }
        } else { est.wrong++; est.streak = 0; }
        T.render();
        return true;
      }
      return false;
    },
  });
})();
