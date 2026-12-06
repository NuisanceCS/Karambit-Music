// Music theory reference sections: modes & more scales, inversions & left-hand patterns, intervals,
// and markings & symbols.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const T = P.Theory, L = T.lib;
  const { esc, note, nameOf, above, keys, data } = L;
  const ROOT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const rootChips = (cur, attr) => `<div class="th-chips">${ROOT_NAMES.map((r) => `<button data-${attr}="${r}" class="${r === cur ? 'on' : ''}">${L.pretty(r)}</button>`).join('')}</div>`;
  let timers = [];
  const stopAll = () => {
    L.stopSound(); // also cuts off notes already sounding or scheduled
    timers.forEach(clearTimeout);
    timers = [];
    unmark();
  };
  // at the natural end: just un-highlight (the last notes ring out)
  const unmark = () => {
    document.querySelectorAll('#thBody .playing').forEach((el) => el.classList.remove('playing'));
    document.querySelectorAll('#thBody .th-pat .th-mode-play').forEach((el) => (el.textContent = '▶ Play'));
  };
  const audioNow = () => P.Synth.ensure().currentTime;

  // ================================================================ Modes & more scales
  // [semitones, scale degree] pairs, so every scale is spelled with the right letters
  const S = (id, name, steps, degs, mood, about, group) => ({ id, name, steps, degs, mood, about, group });
  const SCALES = [
    S('ionian', 'Ionian (major)', [0, 2, 4, 5, 7, 9, 11], [1, 2, 3, 4, 5, 6, 7], 'Happy, bright, settled', 'The ordinary major scale. Mode 1.', 'mode'),
    S('dorian', 'Dorian', [0, 2, 3, 5, 7, 9, 10], [1, 2, 3, 4, 5, 6, 7], 'Cool, soulful minor', 'A minor scale with a brighter 6th. Funk, jazz, folk and lots of pop-rock. Mode 2: a major scale started on its 2nd note.', 'mode'),
    S('phrygian', 'Phrygian', [0, 1, 3, 5, 7, 8, 10], [1, 2, 3, 4, 5, 6, 7], 'Dark, Spanish, tense', 'A minor scale with a lowered 2nd right next to home. Flamenco and metal. Mode 3.', 'mode'),
    S('lydian', 'Lydian', [0, 2, 4, 6, 7, 9, 11], [1, 2, 3, 4, 5, 6, 7], 'Dreamy, floating, magical', 'A major scale with a raised 4th. Film music loves it. Mode 4.', 'mode'),
    S('mixolydian', 'Mixolydian', [0, 2, 4, 5, 7, 9, 10], [1, 2, 3, 4, 5, 6, 7], 'Bluesy, laid-back major', 'A major scale with a lowered 7th. Rock, blues and Celtic tunes. Mode 5.', 'mode'),
    S('aeolian', 'Aeolian (natural minor)', [0, 2, 3, 5, 7, 8, 10], [1, 2, 3, 4, 5, 6, 7], 'Sad, serious', 'The ordinary minor scale. Mode 6.', 'mode'),
    S('locrian', 'Locrian', [0, 1, 3, 5, 6, 8, 10], [1, 2, 3, 4, 5, 6, 7], 'Unstable, uneasy', 'Its home chord is diminished, so it never quite feels at rest. Rarely used for a whole song. Mode 7.', 'mode'),
    S('harmonic', 'Harmonic minor', [0, 2, 3, 5, 7, 8, 11], [1, 2, 3, 4, 5, 6, 7], 'Exotic, dramatic minor', 'Natural minor with a raised 7th. That gives minor keys their strong V chord and the big jump between the 6th and 7th notes.', 'other'),
    S('melodic', 'Melodic minor', [0, 2, 3, 5, 7, 9, 11], [1, 2, 3, 4, 5, 6, 7], 'Smooth minor', 'Natural minor with a raised 6th and 7th, so melodies climb smoothly. In classical music it goes back to natural minor on the way down.', 'other'),
    S('majpent', 'Major pentatonic', [0, 2, 4, 7, 9], [1, 2, 3, 5, 6], 'Open, sunny, folk', 'Just five notes: the major scale without its 4th and 7th. With no half steps, nothing ever clashes. Great for making up melodies.', 'other'),
    S('minpent', 'Minor pentatonic', [0, 3, 5, 7, 10], [1, 3, 4, 5, 7], 'Rock and blues', 'Five notes: the minor scale without its 2nd and 6th. The go-to scale for solos.', 'other'),
    S('blues', 'Blues scale', [0, 3, 5, 6, 7, 10], [1, 3, 4, 5, 5, 7], 'Gritty, bluesy', 'Minor pentatonic plus the "blue note" (the lowered 5th). Slide off it into the 4th or 5th.', 'other'),
    S('majblues', 'Major blues scale', [0, 2, 3, 4, 7, 9], [1, 2, 3, 3, 5, 6], 'Happy blues, country', 'Major pentatonic plus a lowered 3rd that slides up into the real 3rd.', 'other'),
    S('whole', 'Whole-tone', [0, 2, 4, 6, 8, 10], [1, 2, 3, 4, 5, 6], 'Dreamy, blurry, unresolved', 'Six notes, all a whole step apart. There are only two whole-tone scales. Think dream sequences.', 'other'),
  ];
  const BRIGHTNESS = ['lydian', 'ionian', 'mixolydian', 'dorian', 'aeolian', 'phrygian', 'locrian'];
  const MODE_OF = { ionian: 1, dorian: 2, phrygian: 3, lydian: 4, mixolydian: 5, aeolian: 6, locrian: 7 };
  let mRoot = 'C', mScale = 'dorian';

  // The scale's notes compared with the major scale on the same root, e.g. "1 2 ♭3 4 5 6 ♭7"
  function formula(sc) {
    return sc.steps.map((s, i) => {
      const d = sc.degs[i];
      const diff = s - L.MAJOR[d - 1];
      return (diff < 0 ? '♭'.repeat(-diff) : '♯'.repeat(diff)) + d;
    }).join(' ');
  }
  // (the blues scale's "blue note" is written as a lowered 5th: C blues is C E♭ F G♭ G B♭)
  const spell = (root, sc) => sc.steps.map((s, i) => above(root, s, sc.degs[i]));

  function renderModes() {
    const root = note(mRoot);
    const sc = SCALES.find((s) => s.id === mScale) || SCALES[1];
    const notes = spell(root, sc);
    const base = L.baseOf(root.pc);
    const midis = sc.steps.map((s) => base + s).concat(base + 12);
    const chip = (s) => `<button data-mscale="${s.id}" class="${s.id === sc.id ? 'on' : ''}">${esc(s.name)}</button>`;
    let rel = '';
    if (MODE_OF[sc.id] && sc.id !== 'ionian') {
      const parentPc = (root.pc - L.MAJOR[MODE_OF[sc.id] - 1] + 12) % 12;
      const parent = L.ROOTS.find((r) => r.pc === parentPc);
      rel = `<p class="th-dim th-steps">${P.TheoryGuitar && P.TheoryGuitar.on() ? 'Same notes as' : 'Same white-and-black keys as'} <b>${esc(nameOf(parent))} major</b>, just starting on its ${['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th'][MODE_OF[sc.id]]} note.</p>`;
    }
    let h = `<div class="th-bar"><span class="th-dim">Root:</span>${rootChips(mRoot, 'mroot')}</div>
      <div class="th-bar"><span class="th-dim th-lbl">The seven modes</span><div class="th-chips">${SCALES.filter((s) => s.group === 'mode').map(chip).join('')}</div></div>
      <div class="th-bar"><span class="th-dim th-lbl">Other scales</span><div class="th-chips">${SCALES.filter((s) => s.group === 'other').map(chip).join('')}</div></div>
      <div class="th-scale">
        <div class="th-scale-head">
          <div>
            <h3>${esc(nameOf(root))} ${esc(sc.name)}</h3>
            <div class="th-dim"><b>${esc(sc.mood)}.</b> ${esc(sc.about)}</div>
          </div>
          <button class="th-play" ${data(midis.concat(midis.slice(0, -1).reverse()))} data-scale="1">▶ Play up &amp; down</button>
        </div>
        <div class="th-degrees">${notes.map((n, i) => `<button ${data([midis[i]])} title="Play ${esc(nameOf(n))}"><span class="th-deg">${formula(sc).split(' ')[i]}</span>${esc(nameOf(n))}</button>`).join('')}</div>
        ${keys(midis, base, base, base + 12)}
        <p class="th-dim th-steps">Compared with ${esc(nameOf(root))} major: <span class="th-formula">${esc(formula(sc))}</span></p>
        ${rel}
      </div>`;
    if (sc.group === 'mode') {
      h += `<h4 class="th-h">All seven modes on ${esc(nameOf(root))}, brightest to darkest</h4>
        <p class="th-dim">Each step down lowers one more note. Play them in a row to hear the light fade.</p>
        <div class="th-modes">${BRIGHTNESS.map((id) => {
          const m = SCALES.find((s) => s.id === id);
          const mm = m.steps.map((s) => base + s).concat(base + 12);
          return `<button class="th-mode-row${id === sc.id ? ' on' : ''}" ${data(mm)} data-scale="1" data-pick="${id}">
            <span class="th-mode-name">${esc(m.name)}</span><span class="th-formula">${esc(formula(m))}</span><span class="th-dim">${esc(m.mood)}</span><span class="th-mode-play">▶</span></button>`;
        }).join('')}</div>`;
    } else if ((sc.id === 'minpent' || sc.id === 'majpent' || sc.id === 'blues') && P.TheoryGuitar && P.TheoryGuitar.on()) {
      h += `<h4 class="th-h">Try it</h4><ul class="th-list">
        <li>On the guitar this scale is learned as <b>box shapes</b>, five of them, covering the whole neck. <a href="#" data-go="gscales" data-gscale="${sc.id}" data-gpc="${root.pc}">See the ${esc(nameOf(root))} ${esc(sc.name.toLowerCase())} boxes →</a></li>
        <li>Over a ${esc(nameOf(root))}${sc.id === 'majpent' ? '' : 'm'} chord (or a backing track in ${esc(nameOf(root))}), any of these notes in any order sounds good. Start and end your phrases on ${esc(nameOf(root))}.</li>
        ${sc.id === 'blues' ? `<li>Over a 12-bar blues in ${esc(nameOf(root))}, this one scale works for the whole thing. Bend the 4th up toward the blue note.</li>` : ''}
      </ul>`;
    } else if (sc.id === 'minpent' || sc.id === 'majpent' || sc.id === 'blues') {
      h += `<h4 class="th-h">Try it</h4><ul class="th-list">
        <li>The <b>black keys alone</b> are a pentatonic scale: G♭ major pentatonic, or E♭ minor pentatonic if you treat E♭ as home.</li>
        <li>Hold a ${esc(nameOf(root))}${sc.id === 'majpent' ? '' : 'm'} chord (or a low ${esc(nameOf(root))}) in your left hand and play any of these notes in any order with your right. It's very hard to sound wrong.</li>
        ${sc.id === 'blues' ? `<li>Over a 12-bar blues in ${esc(nameOf(root))}, this one scale works for the whole thing.</li>` : ''}
      </ul>`;
    }
    return h;
  }

  T.addTab('modes', {
    render: renderModes,
    click(e, t) {
      if (!t) return false;
      if (t.dataset.mroot) { mRoot = t.dataset.mroot; T.render(); return true; }
      if (t.dataset.mscale) { mScale = t.dataset.mscale; T.render(); return true; }
      if (t.dataset.pick) { // a row in the brightness list: play it and show it
        L.playScale(t.dataset.play.split(',').map(Number));
        mScale = t.dataset.pick;
        const y = document.getElementById('theory').scrollTop;
        T.render();
        document.getElementById('theory').scrollTop = y;
        return true;
      }
      return false;
    },
  });

  // ================================================================ Inversions & left hand
  const INV_TYPES = [
    ['', 'Major', [[0, 1], [4, 3], [7, 5]]],
    ['m', 'Minor', [[0, 1], [3, 3], [7, 5]]],
    ['dim', 'Diminished', [[0, 1], [3, 3], [6, 5]]],
    ['7', 'Dominant 7th', [[0, 1], [4, 3], [7, 5], [10, 7]]],
    ['maj7', 'Major 7th', [[0, 1], [4, 3], [7, 5], [11, 7]]],
    ['m7', 'Minor 7th', [[0, 1], [3, 3], [7, 5], [10, 7]]],
  ];
  const INV_NAMES = ['Root position', '1st inversion', '2nd inversion', '3rd inversion'];
  const INV_ABOUT = ['The root on the bottom. Solid and settled.', 'The 3rd on the bottom. Lighter, wants to keep moving.', 'The 5th on the bottom. Floaty; often used on the way to another chord.', 'The 7th on the bottom. Very unsettled: it wants to step down.'];
  let iRoot = 'C', iType = '';

  // Left-hand patterns. Tones: R root, 3 third, 5 fifth, 8 octave, 10 the third an octave up, L the root an octave down,
  // L5 the fifth below the root, c1/c3/c5 the chord an octave up. Each event: [beat, length in beats, tones]
  const PATTERNS = [
    { id: 'block', name: 'Block chord', about: 'The whole chord at once, held. The simplest accompaniment, and the place to start.', beats: 4, ev: [[0, 4, ['R', '3', '5']]] },
    { id: 'pulse', name: 'Pulsing chord', about: 'The chord repeated on every beat. Instant pop or rock drive.', beats: 4, ev: [[0, 1, ['R', '3', '5']], [1, 1, ['R', '3', '5']], [2, 1, ['R', '3', '5']], [3, 1, ['R', '3', '5']]] },
    { id: 'octave', name: 'Octaves', about: 'The root with the octave above. Big and strong, great for loud bits.', beats: 4, ev: [[0, 2, ['R', '8']], [2, 2, ['R', '8']]] },
    { id: 'broken', name: 'Broken chord (1-5-8-5)', about: 'Root, fifth, octave, fifth in steady eighth notes. The classic pop-ballad left hand.', beats: 4, ev: '0 5 8 5 0 5 8 5' },
    { id: 'arp', name: 'Arpeggio (1-3-5-8)', about: 'Up through the chord one note at a time. Smooth and flowing.', beats: 4, ev: '0 3 5 8 5 3 0 3' },
    { id: 'wide', name: 'Wide arpeggio (1-5-8-10)', about: 'Root, fifth, octave, then the third on top. Spreads the hand wide for a rich, open piano-ballad sound.', beats: 4, ev: '0 5 8 10 8 5 8 5' },
    { id: 'alberti', name: 'Alberti bass (1-5-3-5)', about: 'Low, high, middle, high. The bouncing left hand of Mozart and Haydn.', beats: 4, ev: '0 5 3 5 0 5 3 5' },
    { id: 'waltz', name: 'Waltz (oom-pah-pah)', about: 'A low root, then the chord twice. Three beats to the bar.', beats: 3, ev: [[0, 1, ['L']], [1, 1, ['3', '5', '8']], [2, 1, ['3', '5', '8']]] },
    { id: 'stride', name: 'Stride', about: 'A low bass note, then the chord, swapping between root and fifth. Ragtime and early jazz.', beats: 4, ev: [[0, 1, ['L']], [1, 1, ['R', '3', '5']], [2, 1, ['L5']], [3, 1, ['R', '3', '5']]] },
  ];
  // an eighth-note pattern written as tones ('0' is the root)
  const evs = (p) => (typeof p.ev === 'string' ? p.ev.split(' ').map((t, i) => [i / 2, 0.5, [t === '0' ? 'R' : t]]) : p.ev);
  const toneSemis = (tone, third) => ({ R: 0, 3: third, 5: 7, 8: 12, 10: 12 + third, L: -12, L5: -5 }[tone]);

  // I - V - vi - IV in the chosen key: [root offset from the key, third]
  const PROG = [[0, 4, 'I'], [7, 4, 'V'], [9, 3, 'vi'], [5, 4, 'IV']];
  const lhBase = (pc) => 43 + ((pc - 43 % 12 + 12) % 12); // the root between G2 and F♯3

  function patternSvg(p) {
    const list = evs(p);
    const third = 4, base = 48;
    const all = list.flatMap(([, , tones]) => tones.map((t) => base + toneSemis(t, third)));
    const lo = Math.min(...all), hi = Math.max(...all);
    const W = 220, H = 70, padY = 6;
    const y = (m) => padY + (hi - m) * ((H - 2 * padY - 6) / Math.max(1, hi - lo));
    let s = `<svg class="th-roll" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">`;
    for (let b = 0; b <= p.beats; b++) s += `<line x1="${(b / p.beats) * W}" x2="${(b / p.beats) * W}" y1="0" y2="${H}" class="${b === 0 || b === p.beats ? 'bar' : 'beat'}"/>`;
    for (const [at, len, tones] of list) {
      for (const t of tones) {
        const m = base + toneSemis(t, third);
        s += `<rect x="${(at / p.beats) * W + 1.5}" y="${y(m)}" width="${Math.max(4, (len / p.beats) * W - 3)}" height="6" rx="2"/>`;
      }
    }
    return s + '</svg>';
  }

  function playPattern(p, btn, keyPc) {
    const again = btn.classList.contains('playing');
    stopAll();
    if (again) return; // clicking the one that's playing stops it
    btn.classList.add('playing');
    btn.querySelector('.th-mode-play').textContent = '■ Stop';
    const beat = 60 / 84;
    const t0 = audioNow() + 0.08;
    const list = evs(p);
    PROG.forEach(([off, third, num], bar) => {
      const root = lhBase((keyPc + off) % 12);
      for (const [at, len, tones] of list) {
        for (const t of tones) P.Synth.play(root + toneSemis(t, third), len * beat * 0.95, at === 0 ? 78 : 66, t0 + (bar * p.beats + at) * beat);
      }
      timers.push(setTimeout(() => {
        document.querySelectorAll('.th-prog-step').forEach((el, i) => el.classList.toggle('playing', i === bar));
      }, (bar * p.beats * beat + 0.08) * 1000));
    });
    timers.push(setTimeout(unmark, (PROG.length * p.beats * beat + 0.3) * 1000));
  }

  function inversionsOf(rootName, type) {
    const root = note(rootName);
    const tones = type[2].map(([s, d]) => ({ s, name: nameOf(above(root, s, d)) }));
    const base = 60 + root.pc - (root.pc > 7 ? 12 : 0);
    const out = [];
    for (let k = 0; k < tones.length; k++) {
      const order = tones.slice(k).concat(tones.slice(0, k));
      let prev = -1;
      const midis = order.map((t, i) => {
        let m = base + t.s;
        if (i === 0) { m = base + (t.s % 12); prev = m; return m; }
        while (m <= prev) m += 12;
        while (m - 12 > prev) m -= 12;
        prev = m;
        return m;
      });
      const sym = nameOf(root) + ({ dim: '°' }[type[0]] ?? type[0]);
      out.push({ k, names: order.map((t) => t.name), midis, symbol: k ? `${sym}/${order[0].name}` : sym, rootMidi: midis[order.findIndex((t) => t.s === 0)] });
    }
    return out;
  }

  function renderInversions() {
    const type = INV_TYPES.find((t) => t[0] === iType) || INV_TYPES[0];
    const invs = inversionsOf(iRoot, type);
    const root = note(iRoot);
    const keyName = nameOf(root);
    // I - IV - V - I, first with every chord in root position, then with inversions so the hand barely moves
    const b = 60 + root.pc - (root.pc > 7 ? 12 : 0);
    const jumpy = [[0, 4, 7], [5, 9, 12], [7, 11, 14], [0, 4, 7]].map((c) => c.map((x) => b + x));
    const smooth = [[0, 4, 7], [0, 5, 9], [-1, 2, 7], [0, 4, 7]].map((c) => c.map((x) => b + x));
    const sc = L.scaleOf(root, L.MAJOR);
    const nm = (i) => nameOf(sc[i]);
    const progCard = (label, chords, names, about) => `<button class="th-card th-wide" data-seq="${chords.map((c) => c.join(',')).join(';')}">
      <span class="th-sym">${esc(label)}</span><span class="th-notes">${esc(names)}</span><span class="th-dim">${esc(about)}</span>
      <span class="th-seq">${chords.map((c, i) => `<span><span class="th-seq-name">${esc(names.split(' – ')[i])}</span>${keys(c, -1, Math.min(...jumpy.flat(), ...smooth.flat()), Math.max(...jumpy.flat(), ...smooth.flat()))}</span>`).join('')}</span></button>`;
    return `<div class="th-explain th-narrow">
        <h3>Inversions</h3>
        <p>An <b>inversion</b> is the same chord with a different note on the bottom. C E G, E G C and G C E are all a C chord: they use the same three notes, just stacked in a different order.</p>
        <p><b>Why bother?</b> Moving from chord to chord, you can pick the version that's closest to where your hand already is. Less jumping means smoother sound and easier playing. Sheet music writes an inversion as a slash chord: <b>C/E</b> means a C chord with E on the bottom.</p>
      </div>
      <div class="th-bar"><span class="th-dim">Root:</span>${rootChips(iRoot, 'iroot')}</div>
      <div class="th-bar"><span class="th-dim">Chord:</span><div class="th-chips">${INV_TYPES.map((t) => `<button data-itype="${t[0]}" class="${t[0] === type[0] ? 'on' : ''}">${esc(t[1])}</button>`).join('')}</div></div>
      ${L.fingerBar()}
      <div class="th-grid th-inv">${invs.map((v) => `<button class="th-card" ${data(v.midis)} title="Play ${esc(v.symbol)}">
        <span class="th-num">${esc(INV_NAMES[v.k])}</span><span class="th-sym">${esc(v.symbol)}</span>
        <span class="th-notes">${esc(v.names.join(' '))} (bottom to top)</span>
        ${keys(v.midis, v.rootMidi, Math.min(...v.midis), Math.max(...v.midis), L.fingersFor(v.midis, L.fingerHand))}
        <span class="th-dim th-small">${esc(INV_ABOUT[v.k])}</span></button>`).join('')}</div>
      <h4 class="th-h">Hear the difference</h4>
      <p class="th-dim">The same four chords (I – IV – V – I in ${esc(keyName)} major), played two ways.</p>
      <div class="th-grid th-two">
        ${progCard('All in root position', jumpy, `${nm(0)} – ${nm(3)} – ${nm(4)} – ${nm(0)}`, 'The whole hand jumps up and back down.')}
        ${progCard('With inversions', smooth, `${nm(0)} – ${nm(3)}/${nm(0)} – ${nm(4)}/${nm(6)} – ${nm(0)}`, 'Fingers move one or two keys at most. Smoother, and easier.')}
      </div>
      <h3 class="th-h2">Left-hand patterns</h3>
      <p class="th-dim">Once you know a song's chords, these are ways to play them with your left hand. Each one plays over
        <span class="th-progline">${PROG.map(([off, third, num]) => `<span class="th-prog-step">${num} (${esc(nameOf(L.ROOTS.find((r) => r.pc === (root.pc + off) % 12)))}${third === 3 ? 'm' : ''})</span>`).join(' – ')}</span>
        in ${esc(keyName)} major, one of the most common progressions in pop.</p>
      <div class="th-grid th-pats">${PATTERNS.map((p) => `<button class="th-card th-pat" data-pat="${p.id}">
        <span class="th-sym">${esc(p.name)}</span><span class="th-dim th-small">${esc(p.about)}</span>${patternSvg(p)}
        <span class="th-mode-play">▶ Play</span></button>`).join('')}</div>`;
  }

  T.addTab('inversions', {
    render: renderInversions,
    leave: stopAll,
    click(e, t) {
      if (!t) return false;
      if (t.dataset.play) { stopAll(); return false; } // a chord card: stop the pattern, then it plays as usual
      if (t.dataset.iroot) { iRoot = t.dataset.iroot; T.render(); return true; }
      if (t.dataset.itype != null) { iType = t.dataset.itype; T.render(); return true; }
      if (t.dataset.pat) { playPattern(PATTERNS.find((p) => p.id === t.dataset.pat), t, note(iRoot).pc); return true; }
      if (t.dataset.seq) {
        const again = t.classList.contains('playing');
        stopAll();
        if (again) return true;
        t.classList.add('playing');
        t.dataset.seq.split(';').forEach((c, j) => timers.push(setTimeout(() => L.playChord(c.split(',').map(Number), true), j * 900)));
        timers.push(setTimeout(unmark, 3700));
        return true;
      }
      return false;
    },
  });

  // ================================================================ Intervals
  // [half steps, letter steps, name, short, feel, a tune that starts with it (going up)]
  const INTERVALS = [
    [1, 2, 'Minor 2nd', 'm2', 'Crunchy, tense: the two keys right next to each other.', 'the "Jaws" theme'],
    [2, 2, 'Major 2nd', 'M2', 'A plain step, like walking up a scale.', '"Happy Birthday" (Hap-py BIRTH)'],
    [3, 3, 'Minor 3rd', 'm3', 'Sad, gentle. The bottom of a minor chord.', '"Greensleeves"'],
    [4, 3, 'Major 3rd', 'M3', 'Bright and happy. The bottom of a major chord.', '"When the Saints Go Marching In"'],
    [5, 4, 'Perfect 4th', 'P4', 'Open and strong, a call to attention.', '"Here Comes the Bride"'],
    [6, 4, 'Tritone', 'TT', 'Spooky and restless: exactly half an octave.', '"The Simpsons" theme'],
    [7, 5, 'Perfect 5th', 'P5', 'Strong, hollow, stable. Power chords are built on it.', '"Twinkle Twinkle Little Star"'],
    [8, 6, 'Minor 6th', 'm6', 'Bittersweet and yearning.', '"The Entertainer" (the leap in bar 1)'],
    [9, 6, 'Major 6th', 'M6', 'Warm and sweet.', '"My Bonnie Lies Over the Ocean"'],
    [10, 7, 'Minor 7th', 'm7', 'Bluesy, unfinished.', '"Somewhere" from West Side Story'],
    [11, 7, 'Major 7th', 'M7', 'Very tense: one key short of an octave.', '"Take On Me" (the chorus leap)'],
    [12, 8, 'Octave', 'P8', 'The same note, higher. Sounds almost like one note.', '"Somewhere Over the Rainbow"'],
  ];
  let ivRoot = 'C';

  function renderIntervals() {
    const root = note(ivRoot);
    const gtr = P.TheoryGuitar && P.TheoryGuitar.on();
    const base = gtr ? L.baseOf(root.pc) : 60 + root.pc - (root.pc > 7 ? 12 : 0);
    return `<div class="th-explain th-narrow">
        <h3>Intervals</h3>
        <p>An <b>interval</b> is the distance between two notes. It's measured in <b>half steps</b>: ${gtr ? 'one fret to the next on the same string.' : 'one key to the very next key, black or white.'}</p>
        <p>The <b>number</b> counts letter names, including both ends (C up to E is C-D-E, so a 3rd). The <b>quality</b> (major, minor, perfect) tells you the exact size. Linking each interval to a tune you know is the quickest way to recognise them by ear. Test yourself in <a href="#" data-go="ear">Ear training</a>.</p>
      </div>
      <div class="th-bar"><span class="th-dim">Starting note:</span>${rootChips(ivRoot, 'ivroot')}</div>
      <div class="th-ivs">${INTERVALS.map(([semi, deg, name, short, feel, tune]) => {
        const top = above(root, semi % 12, deg);
        const a = base, b = base + semi;
        return `<div class="th-iv">
          <div class="th-iv-head"><span class="th-iv-short">${short}</span><b>${esc(name)}</b><span class="th-dim">${semi} half step${semi > 1 ? 's' : ''}</span></div>
          <div class="th-iv-notes">${esc(nameOf(root))} → ${esc(nameOf(top))}</div>
          ${keys([a, b], a, a, b)}
          <div class="th-dim th-small">${esc(feel)}</div>
          <div class="th-iv-tune">Think: ${esc(tune)}</div>
          <div class="th-iv-btns"><button data-iv="${a},${b}" data-how="up" title="Low then high">↑ Up</button><button data-iv="${a},${b}" data-how="down" title="High then low">↓ Down</button><button data-iv="${a},${b}" data-how="both" title="Both at once">Together</button></div>
        </div>`;
      }).join('')}</div>`;
  }

  function playInterval(a, b, how) {
    L.stopSound();
    P.Synth.ensure();
    const t0 = audioNow() + 0.03;
    if (how === 'both') { P.Synth.play(a, 1.4, 80, t0); P.Synth.play(b, 1.4, 80, t0); return; }
    const [x, y] = how === 'down' ? [b, a] : [a, b];
    P.Synth.play(x, 0.7, 80, t0);
    P.Synth.play(y, 1.0, 80, t0 + 0.6);
  }
  P.Theory.playInterval = playInterval;
  P.Theory.INTERVALS = INTERVALS;

  T.addTab('intervals', {
    render: renderIntervals,
    click(e, t) {
      if (!t) return false;
      if (t.dataset.ivroot) { ivRoot = t.dataset.ivroot; T.render(); return true; }
      if (t.dataset.iv) { const [a, b] = t.dataset.iv.split(',').map(Number); playInterval(a, b, t.dataset.how); return true; }
      return false;
    },
  });

  // ================================================================ Markings & symbols
  const dyn = (s) => `<i class="th-dyn">${s}</i>`;
  const word = (s) => `<i class="th-word">${s}</i>`;
  const glyph = (s) => `<span class="th-glyph">${s}</span>`;
  // a small note with a mark above it
  function marked(mark) {
    const marks = {
      dot: '<circle cx="15" cy="9" r="2.2"/>',
      wedge: '<path d="M12.5 5 L17.5 5 L15 12 Z"/>',
      line: '<rect x="10" y="8" width="10" height="2.2" rx="1"/>',
      accent: '<path d="M8 4 L22 9 L8 14" fill="none" stroke-width="2"/>',
      marcato: '<path d="M10 13 L15 3 L20 13" fill="none" stroke-width="2.4"/>',
      fermata: '<path d="M6 13 A9 9 0 0 1 24 13" fill="none" stroke-width="2"/><circle cx="15" cy="11" r="1.8"/>',
      mordent: '<path d="M5 12 L9 6 L12 11 L15 6 L18 11 L21 6 L25 12" fill="none" stroke-width="2"/>',
      lower: '<path d="M5 12 L9 6 L12 11 L15 6 L18 11 L21 6 L25 12 M15 2 L15 15" fill="none" stroke-width="2"/>',
      turn: '<path d="M6 10 C6 4 13 4 15 9 C17 14 24 14 24 8" fill="none" stroke-width="2.2"/>',
      trill: '<text x="15" y="13" text-anchor="middle" font-size="12" font-style="italic" font-weight="700" font-family="Georgia, serif">tr</text>',
    };
    return `<svg class="th-mark" viewBox="0 0 30 44" aria-hidden="true"><g fill="currentColor" stroke="currentColor">${marks[mark]}</g>
      <ellipse cx="13" cy="37" rx="5.4" ry="4" transform="rotate(-20 13 37)" fill="currentColor"/><line x1="18" y1="36" x2="18" y2="18" stroke="currentColor" stroke-width="1.6"/></svg>`;
  }
  const hairpin = (cresc) => `<svg class="th-mark wide" viewBox="0 0 60 20" aria-hidden="true"><path d="${cresc ? 'M58 3 L2 10 L58 17' : 'M2 3 L58 10 L2 17'}" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const slur = `<svg class="th-mark wide" viewBox="0 0 60 30" aria-hidden="true"><path d="M6 8 Q30 -4 54 8" fill="none" stroke="currentColor" stroke-width="1.8"/><g fill="currentColor"><ellipse cx="10" cy="24" rx="5" ry="3.6"/><ellipse cx="30" cy="20" rx="5" ry="3.6"/><ellipse cx="50" cy="16" rx="5" ry="3.6"/></g></svg>`;
  const tie = `<svg class="th-mark wide" viewBox="0 0 60 30" aria-hidden="true"><g fill="currentColor"><ellipse cx="12" cy="18" rx="5" ry="3.6"/><ellipse cx="48" cy="18" rx="5" ry="3.6"/></g><path d="M14 24 Q30 32 46 24" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
  const pedalLine = `<svg class="th-mark wide" viewBox="0 0 60 20" aria-hidden="true"><path d="M2 2 L2 16 L26 16 L30 8 L34 16 L58 16 L58 2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const arpeggio = `<svg class="th-mark" viewBox="0 0 30 44" aria-hidden="true"><path d="M8 4 q3 3 0 6 q-3 3 0 6 q3 3 0 6 q-3 3 0 6 q3 3 0 6" fill="none" stroke="currentColor" stroke-width="1.6"/><g fill="currentColor"><ellipse cx="20" cy="10" rx="4.5" ry="3.3"/><ellipse cx="20" cy="22" rx="4.5" ry="3.3"/><ellipse cx="20" cy="34" rx="4.5" ry="3.3"/></g></svg>`;
  const grace = (slash) => `<svg class="th-mark" viewBox="0 0 40 44" aria-hidden="true"><g fill="currentColor" stroke="currentColor"><ellipse cx="9" cy="26" rx="3.6" ry="2.6"/><line x1="12.3" y1="25" x2="12.3" y2="10" stroke-width="1.2"/><path d="M12.3 10 q5 3 4 8" fill="none" stroke-width="1.2"/>${slash ? '<line x1="7" y1="21" x2="18" y2="13" stroke-width="1.2"/>' : ''}<ellipse cx="27" cy="34" rx="5.4" ry="4"/><line x1="32" y1="33" x2="32" y2="14" stroke-width="1.6"/></g></svg>`;

  const MARKINGS = [
    ['Dynamics: how loud', [
      [dyn('ppp'), 'pianississimo', 'As soft as you can.'],
      [dyn('pp'), 'pianissimo', 'Very soft.'],
      [dyn('p'), 'piano', 'Soft.'],
      [dyn('mp'), 'mezzo-piano', 'Medium soft.'],
      [dyn('mf'), 'mezzo-forte', 'Medium loud. If nothing is marked, play about here.'],
      [dyn('f'), 'forte', 'Loud.'],
      [dyn('ff'), 'fortissimo', 'Very loud.'],
      [dyn('fff'), 'fortississimo', 'As loud as you can.'],
      [dyn('sfz'), 'sforzando', 'A sudden, strong accent on this one note or chord.'],
      [dyn('fp'), 'forte-piano', 'Loud, then immediately soft.'],
      [hairpin(true) + ' ' + word('cresc.'), 'crescendo', 'Gradually get louder.'],
      [hairpin(false) + ' ' + word('dim.'), 'diminuendo / decrescendo', 'Gradually get softer.'],
      [word('subito'), 'subito (sub.)', 'Suddenly: "subito p" means drop to soft at once.'],
    ]],
    ['Tempo: how fast', [
      [word('Grave'), 'Grave', 'Very slow and serious (about 25–45 beats per minute).'],
      [word('Largo'), 'Largo', 'Broad and slow (40–60).'],
      [word('Adagio'), 'Adagio', 'Slow and relaxed (55–75).'],
      [word('Andante'), 'Andante', 'A walking pace (75–105).'],
      [word('Moderato'), 'Moderato', 'Moderate (100–120).'],
      [word('Allegretto'), 'Allegretto', 'Fairly quick (100–125).'],
      [word('Allegro'), 'Allegro', 'Fast and bright (120–155).'],
      [word('Vivace'), 'Vivace', 'Lively and fast (155–175).'],
      [word('Presto'), 'Presto', 'Very fast (170–200).'],
      ['<span class="th-glyph">♩</span> = 120', 'Metronome mark', '120 quarter-note beats per minute.'],
      [word('rit.') + ' ' + word('rall.'), 'ritardando / rallentando', 'Gradually slow down.'],
      [word('accel.'), 'accelerando', 'Gradually speed up.'],
      [word('a tempo'), 'a tempo', 'Back to the speed from before the slowing down or speeding up.'],
      [word('rubato'), 'rubato', 'Bend the timing freely for expression: push ahead a little, then hold back.'],
      [marked('fermata'), 'Fermata', 'Hold this note (or rest) longer than written, until it feels right to move on.'],
      [word('meno mosso') + ' / ' + word('più mosso'), 'meno mosso / più mosso', 'A bit slower / a bit faster.'],
    ]],
    ['Articulation: how each note is played', [
      [marked('dot'), 'Staccato', 'Short and detached: let go early.'],
      [marked('wedge'), 'Staccatissimo', 'Very short and sharp.'],
      [marked('line'), 'Tenuto', 'Hold for the full length, with a little weight.'],
      [marked('accent'), 'Accent', 'Play this note louder than those around it.'],
      [marked('marcato'), 'Marcato', 'A strong, heavy accent.'],
      [slur, 'Slur (legato)', 'A curve over different notes: play them smoothly connected, no gaps.'],
      [tie, 'Tie', 'A curve joining two of the same note: play once and hold for both lengths together.'],
      [word('legato'), 'legato', 'Smoothly connected.'],
      [word('non legato'), 'non legato', 'Slightly separated, but not short.'],
    ]],
    ['Pedals', [
      ['<span class="th-ped">Ped.</span> … <span class="th-ped">✱</span>', 'Sustain pedal', 'Press the right pedal at "Ped." and lift it at the star. Notes keep ringing while it is down.'],
      [pedalLine, 'Pedal line', 'Pedal down for the length of the line. Each notch: lift and press again quickly, to clear the old sound.'],
      [word('una corda'), 'una corda', 'Press the left (soft) pedal.'],
      [word('tre corde'), 'tre corde', 'Let the soft pedal back up.'],
      [word('senza Ped.'), 'senza pedale', 'Without the sustain pedal.'],
    ]],
    ['Repeats and the road map', [
      [glyph('𝄆') + ' … ' + glyph('𝄇'), 'Repeat signs', 'Play the music between them twice. With no opening sign, go back to the start.'],
      ['<span class="th-volta">1.</span><span class="th-volta">2.</span>', '1st and 2nd endings', 'Play the 1st ending the first time, then repeat and skip to the 2nd ending.'],
      [word('D.C.'), 'Da Capo', 'Go back to the very beginning.'],
      [glyph('𝄋') + ' ' + word('D.S.'), 'Dal Segno', 'Go back to the sign 𝄋.'],
      [word('Fine'), 'Fine', 'The end (after a D.C. or D.S.).'],
      [word('D.C. al Fine'), 'Da Capo al Fine', 'Back to the start, then stop at "Fine".'],
      [glyph('𝄌') + ' ' + word('D.S. al Coda'), 'al Coda', 'Go back, play until "To Coda", then jump to the 𝄌 Coda section at the end.'],
      [word('simile'), 'simile', 'Keep going the same way (same pedalling, same articulation…).'],
    ]],
    ['Ornaments: decorations', [
      [marked('trill'), 'Trill', 'Alternate quickly between the note and the one above it.'],
      [marked('mordent'), 'Mordent', 'A quick flick: the note, the one above, then the note again.'],
      [marked('lower'), 'Lower mordent', 'The note, the one below, then the note again.'],
      [marked('turn'), 'Turn', 'Wrap around the note: above, the note, below, the note.'],
      [grace(true), 'Grace note (acciaccatura)', 'A tiny note with a slash: squeeze it in as quickly as possible just before the main note.'],
      [grace(false), 'Appoggiatura', 'A tiny note without a slash: it leans on the main note and usually takes half its time.'],
      [arpeggio, 'Rolled chord', 'A wavy line before a chord: spread it quickly from the bottom note up, like a harp.'],
      [word('gliss.'), 'Glissando', 'Slide across the keys (usually with the back of a finger).'],
    ]],
    ['Octaves, hands and fingers', [
      [word('8va') + '<span class="th-dash">- - -┐</span>', 'Ottava', 'Play an octave higher than written, for as long as the dashed line lasts.'],
      [word('8vb'), 'Ottava bassa', 'Play an octave lower.'],
      [word('15ma'), 'Quindicesima', 'Two octaves higher.'],
      [word('loco'), 'loco', 'Back to normal, as written.'],
      [word('R.H.') + ' ' + word('L.H.'), 'Right hand / left hand', 'Also written m.d. and m.s. (Italian), or m.d. and m.g. (French).'],
      ['<span class="th-fing">1 2 3 4 5</span>', 'Fingering', 'Numbers over notes say which finger: 1 thumb, 2 index, 3 middle, 4 ring, 5 little finger.'],
    ]],
    ['Expression words', [
      [word('dolce'), 'dolce', 'Sweetly.'],
      [word('cantabile'), 'cantabile', 'In a singing way.'],
      [word('espressivo'), 'espressivo (espr.)', 'With feeling.'],
      [word('leggiero'), 'leggiero', 'Lightly.'],
      [word('sostenuto'), 'sostenuto', 'Sustained, holding back a little.'],
      [word('tranquillo'), 'tranquillo', 'Calmly.'],
      [word('agitato'), 'agitato', 'Restless, agitated.'],
      [word('maestoso'), 'maestoso', 'Majestic.'],
      [word('grazioso'), 'grazioso', 'Gracefully.'],
      [word('con moto'), 'con moto', 'With movement: don’t drag.'],
      [word('sempre'), 'sempre', 'Always (e.g. "sempre p": stay soft).'],
      [word('poco a poco'), 'poco a poco', 'Little by little.'],
      [word('molto') + ' / ' + word('poco'), 'molto / poco', 'Very / a little.'],
      [word('non troppo'), 'non troppo', 'Not too much ("Allegro non troppo": fast, but not too fast).'],
    ]],
    ['Notes, clefs and accidentals', [
      [glyph('𝄞'), 'Treble clef', 'Its curl wraps round the G above middle C. Usually the right hand.'],
      [glyph('𝄢'), 'Bass clef', 'Its two dots sit either side of the F below middle C. Usually the left hand.'],
      [glyph('♯'), 'Sharp', 'Raise the note a half step (the very next key up).'],
      [glyph('♭'), 'Flat', 'Lower the note a half step.'],
      [glyph('♮'), 'Natural', 'Cancel a sharp or flat: play the plain white key.'],
      [glyph('𝄪') + ' ' + glyph('𝄫'), 'Double sharp / double flat', 'Raise or lower by two half steps.'],
      ['', 'Accidentals last the bar', 'A sharp, flat or natural in the music lasts until the next bar line, for that note only.'],
      ['<span class="th-fing">4<br>4</span>', 'Time signature', 'Top: beats in a bar. Bottom: which note gets the beat (4 = quarter note). See Rhythm.'],
    ]],
  ];
  let markQuery = '';

  function renderMarkings() {
    const q = markQuery.trim().toLowerCase();
    const strip = (s) => s.replace(/<[^>]*>/g, ' ');
    const sections = MARKINGS.map(([title, items]) => {
      const shown = q ? items.filter((it) => (strip(it[0]) + ' ' + it[1] + ' ' + it[2]).toLowerCase().includes(q)) : items;
      if (!shown.length) return '';
      return `<h4 class="th-h">${esc(title)}</h4><div class="th-marks">${shown.map(([sym, name, meaning]) =>
        `<div class="th-markrow"><div class="th-sym-cell">${sym}</div><div><b>${esc(name)}</b><div class="th-dim">${esc(meaning)}</div></div></div>`).join('')}</div>`;
    }).join('');
    return `<div class="th-bar"><input id="thMarkSearch" class="th-search" type="search" placeholder="Search, e.g. staccato, rit., pedal" value="${esc(markQuery)}"></div>
      <div id="thMarkList">${sections || '<p class="th-dim">Nothing matches that.</p>'}</div>`;
  }

  T.addTab('markings', {
    render: renderMarkings,
    after() {
      const box = document.getElementById('thMarkSearch');
      box.oninput = () => {
        markQuery = box.value;
        const pos = box.selectionStart;
        T.render();
        const nb = document.getElementById('thMarkSearch');
        nb.focus();
        nb.setSelectionRange(pos, pos);
      };
    },
  });
})();
