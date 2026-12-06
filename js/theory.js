// Music theory reference (the note button in the toolbar). "Scales" shows every major and minor key with its notes and the
// chords that belong to it; "Chords" lists every kind of chord, by family, on all twelve roots.
// Everything is spelled properly (F♯ major has an E♯, C° has a G♭) and every scale and chord can be clicked to hear it.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------- spelling
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const NAT = [0, 2, 4, 5, 7, 9, 11];
  const ACC = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
  const note = (name) => { // 'F#' / 'Bb' -> {l, acc, pc}
    const l = LETTERS.indexOf(name[0]);
    const acc = (name.match(/#/g) || []).length - (name.match(/b/g) || []).length;
    return { l, acc, pc: (NAT[l] + acc + 12) % 12 };
  };
  const nameOf = (n) => LETTERS[n.l] + ACC[n.acc];
  // The note `semis` above `root`, written on the letter `degree` steps up (1 = the root's own letter)
  function above(root, semis, degree) {
    const l = (root.l + degree - 1) % 7;
    const pc = (root.pc + semis) % 12;
    const acc = ((pc - NAT[l] + 18) % 12) - 6;
    return { l, acc, pc };
  }

  // ---------------------------------------------------------------- chords
  // [symbol suffix, name, [[semitones, degree], ...], formula, about]
  const T = (sym, name, tones, formula, about) => ({ sym, name, tones, formula, about });
  const FAMILIES = [
    { id: 'major', name: 'Major', about: 'Bright and settled. The most common chord there is.', types: [
      T('', 'Major', [[0, 1], [4, 3], [7, 5]], '1 3 5', 'Root, major 3rd, perfect 5th.'),
    ] },
    { id: 'minor', name: 'Minor', about: 'Darker or sadder than major: only the middle note moves down a half step.', types: [
      T('m', 'Minor', [[0, 1], [3, 3], [7, 5]], '1 ♭3 5', 'Root, minor 3rd, perfect 5th.'),
    ] },
    { id: 'dim', name: 'Diminished', about: 'Tense and unstable, built from stacked minor 3rds. They want to move somewhere else.', types: [
      T('dim', 'Diminished', [[0, 1], [3, 3], [6, 5]], '1 ♭3 ♭5', 'A minor chord with its 5th lowered. Written C° or Cdim.'),
      T('dim7', 'Diminished 7th', [[0, 1], [3, 3], [6, 5], [9, 7]], '1 ♭3 ♭5 𝄫7', 'Four notes, each a minor 3rd apart. Written C°7.'),
      T('m7b5', 'Half-diminished 7th', [[0, 1], [3, 3], [6, 5], [10, 7]], '1 ♭3 ♭5 ♭7', 'A diminished chord with a minor 7th on top. Written Cø7 or Cm7♭5.'),
    ] },
    { id: 'aug', name: 'Augmented', about: 'Dreamy and unresolved, built from stacked major 3rds.', types: [
      T('aug', 'Augmented', [[0, 1], [4, 3], [8, 5]], '1 3 ♯5', 'A major chord with its 5th raised. Written C+ or Caug.'),
      T('7#5', 'Augmented 7th', [[0, 1], [4, 3], [8, 5], [10, 7]], '1 3 ♯5 ♭7', 'An augmented chord with a minor 7th. Written C+7 or C7♯5.'),
    ] },
    { id: 'sus', name: 'Suspended', about: 'The 3rd is swapped for the 2nd or 4th, so the chord is neither major nor minor: open and waiting.', types: [
      T('sus2', 'Suspended 2nd', [[0, 1], [2, 2], [7, 5]], '1 2 5', 'The 3rd replaced by the 2nd.'),
      T('sus4', 'Suspended 4th', [[0, 1], [5, 4], [7, 5]], '1 4 5', 'The 3rd replaced by the 4th. Often resolves to the plain major chord.'),
      T('7sus4', '7th suspended 4th', [[0, 1], [5, 4], [7, 5], [10, 7]], '1 4 5 ♭7', 'A sus4 chord with a minor 7th.'),
    ] },
    { id: 'power', name: 'Power chord', about: 'Just the root and 5th: no 3rd, so it is neither major nor minor.', types: [
      T('5', 'Power chord', [[0, 1], [7, 5], [12, 8]], '1 5 (8)', 'Root and 5th, often with the root again on top.'),
    ] },
    { id: 'sixth', name: 'Sixth', about: 'A triad with the 6th added: warm and a little old-fashioned.', types: [
      T('6', 'Major 6th', [[0, 1], [4, 3], [7, 5], [9, 6]], '1 3 5 6', 'A major chord plus the 6th.'),
      T('m6', 'Minor 6th', [[0, 1], [3, 3], [7, 5], [9, 6]], '1 ♭3 5 6', 'A minor chord plus the (major) 6th.'),
    ] },
    { id: 'seventh', name: 'Seventh', about: 'A triad with a 7th on top. The backbone of jazz, blues and pop.', types: [
      T('7', 'Dominant 7th', [[0, 1], [4, 3], [7, 5], [10, 7]], '1 3 5 ♭7', 'A major chord plus a minor 7th. Pulls strongly toward the chord a 5th below.'),
      T('maj7', 'Major 7th', [[0, 1], [4, 3], [7, 5], [11, 7]], '1 3 5 7', 'A major chord plus a major 7th. Smooth and dreamy.'),
      T('m7', 'Minor 7th', [[0, 1], [3, 3], [7, 5], [10, 7]], '1 ♭3 5 ♭7', 'A minor chord plus a minor 7th. Mellow.'),
      T('mMaj7', 'Minor-major 7th', [[0, 1], [3, 3], [7, 5], [11, 7]], '1 ♭3 5 7', 'A minor chord plus a major 7th. Mysterious.'),
    ] },
    { id: 'added', name: 'Added & ninth', about: 'Extra colour from the 9th (the 2nd an octave up).', types: [
      T('add9', 'Add 9', [[0, 1], [4, 3], [7, 5], [14, 9]], '1 3 5 9', 'A major chord with the 9th added (no 7th).'),
      T('madd9', 'Minor add 9', [[0, 1], [3, 3], [7, 5], [14, 9]], '1 ♭3 5 9', 'A minor chord with the 9th added (no 7th).'),
      T('9', 'Dominant 9th', [[0, 1], [4, 3], [7, 5], [10, 7], [14, 9]], '1 3 5 ♭7 9', 'A dominant 7th plus the 9th.'),
      T('maj9', 'Major 9th', [[0, 1], [4, 3], [7, 5], [11, 7], [14, 9]], '1 3 5 7 9', 'A major 7th plus the 9th.'),
      T('m9', 'Minor 9th', [[0, 1], [3, 3], [7, 5], [10, 7], [14, 9]], '1 ♭3 5 ♭7 9', 'A minor 7th plus the 9th.'),
    ] },
    { id: 'ext', name: 'Eleventh & thirteenth', about: 'Big, rich chords that keep stacking 3rds. On the piano some notes are usually left out.', types: [
      T('11', 'Dominant 11th', [[0, 1], [7, 5], [10, 7], [14, 9], [17, 11]], '1 (3) 5 ♭7 9 11', 'The 3rd is normally left out, since it clashes with the 11th.'),
      T('m11', 'Minor 11th', [[0, 1], [3, 3], [7, 5], [10, 7], [14, 9], [17, 11]], '1 ♭3 5 ♭7 9 11', 'A minor 9th plus the 11th.'),
      T('13', 'Dominant 13th', [[0, 1], [4, 3], [10, 7], [14, 9], [21, 13]], '1 3 (5) ♭7 9 13', 'The 5th and 11th are normally left out.'),
      T('maj13', 'Major 13th', [[0, 1], [4, 3], [11, 7], [14, 9], [21, 13]], '1 3 (5) 7 9 13', 'The 5th and 11th are normally left out.'),
    ] },
    { id: 'altered', name: 'Altered dominant', about: 'Dominant 7ths with a bent 5th or 9th, for extra tension before resolving.', types: [
      T('7b5', '7 flat 5', [[0, 1], [4, 3], [6, 5], [10, 7]], '1 3 ♭5 ♭7', 'A dominant 7th with its 5th lowered.'),
      T('7b9', '7 flat 9', [[0, 1], [4, 3], [7, 5], [10, 7], [13, 9]], '1 3 5 ♭7 ♭9', 'A dominant 7th with a lowered 9th.'),
      T('7#9', '7 sharp 9', [[0, 1], [4, 3], [7, 5], [10, 7], [15, 9]], '1 3 5 ♭7 ♯9', 'The "Hendrix chord": major and minor 3rd at once.'),
    ] },
  ];
  const DISPLAY = { dim: '°', dim7: '°7', m7b5: 'ø7', aug: '+', '7#5': '+7', '7b5': '7♭5', '7b9': '7♭9', '7#9': '7♯9' };
  const symbolOf = (root, sym) => nameOf(root) + (DISPLAY[sym] != null ? DISPLAY[sym] : sym);

  // The roots chords are shown on: the usual spelling of each of the twelve notes
  const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map(note);

  // A chord on a root: its spelled notes and the keys to show / play (root position from the root near middle C)
  function chord(root, type) {
    const base = 60 + root.pc;
    return { symbol: symbolOf(root, type.sym), sym: type.sym, names: type.tones.map(([s, d]) => nameOf(above(root, s, d))), midis: type.tones.map(([s]) => base + s), root: base };
  }
  // In guitar mode (theory-guitar.js), chords show as chord boxes and scales on the neck instead of piano keys
  const G = () => (P.TheoryGuitar && P.TheoryGuitar.on() ? P.TheoryGuitar : null);
  // Where a scale starts: from middle C on the piano; on the guitar from the low E up (E2 to D♯3: first position)
  const baseOf = (pc) => (G() ? 40 + ((pc + 8) % 12) : 60 + pc);

  // ---------------------------------------------------------------- scales
  const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
  const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MINOR_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const OTHER_NAME = { 'Db': 'C♯', 'F#': 'G♭', 'B': 'C♭', 'C#': 'D♭', 'Eb': 'D♯', 'G#': 'A♭' }; // the same key with the other spelling
  const scaleOf = (tonic, steps) => steps.map((s, i) => above(tonic, s, i + 1));

  const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
  function keySignature(notes) {
    const sharps = SHARP_ORDER.filter((l) => notes.some((n) => LETTERS[n.l] === l && n.acc > 0));
    const flats = SHARP_ORDER.slice().reverse().filter((l) => notes.some((n) => LETTERS[n.l] === l && n.acc < 0));
    if (sharps.length) return `${sharps.length} sharp${sharps.length > 1 ? 's' : ''}: ${sharps.map((l) => l + '♯').join(' ')}`;
    if (flats.length) return `${flats.length} flat${flats.length > 1 ? 's' : ''}: ${flats.map((l) => l + '♭').join(' ')}`;
    return 'no sharps or flats';
  }

  // What a stack of notes is, from its intervals above the bottom note
  const QUALITY = {
    '4,7': ['', 'major'], '3,7': ['m', 'minor'], '3,6': ['dim', 'diminished'], '4,8': ['aug', 'augmented'],
    '4,7,11': ['maj7', 'major 7th'], '4,7,10': ['7', 'dominant 7th'], '3,7,10': ['m7', 'minor 7th'], '3,6,10': ['m7b5', 'half-diminished 7th'],
    '3,6,9': ['dim7', 'diminished 7th'], '3,7,11': ['mMaj7', 'minor-major 7th'], '4,8,11': ['augMaj7', 'augmented major 7th'],
  };
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  function numeral(deg, sym) {
    const low = /^(m|dim|m7|m7b5|dim7|mMaj7)$/.test(sym);
    let r = low ? ROMAN[deg].toLowerCase() : ROMAN[deg];
    return r + ({ dim: '°', dim7: '°7', m7b5: 'ø7', aug: '+', augMaj7: '+maj7', maj7: 'maj7', '7': '7', m7: '7', mMaj7: '(maj7)' }[sym] || '');
  }
  // The chord built on each degree of a scale by stacking every other note (3 notes, or 4 for sevenths)
  function diatonic(notes, size, base) {
    return notes.map((r, i) => {
      const pick = [0, 2, 4, 6].slice(0, size).map((k) => notes[(i + k) % 7]);
      const ivs = pick.slice(1).map((n) => (n.pc - r.pc + 12) % 12);
      const [sym, quality] = QUALITY[ivs.join(',')] || ['?', ''];
      const rootMidi = base + ((r.pc - notes[0].pc + 12) % 12);
      let prev = rootMidi;
      const midis = pick.map((n, k) => { if (!k) return rootMidi; let m = prev + ((n.pc - prev % 12 + 12) % 12 || 12); prev = m; return m; });
      return { numeral: numeral(i, sym), symbol: symbolOf(r, sym === 'augMaj7' ? '+maj7' : sym), sym, quality, names: pick.map(nameOf), midis, root: rootMidi };
    });
  }

  // ---------------------------------------------------------------- drawing
  const BLACK = new Set([1, 3, 6, 8, 10]);
  // A small keyboard with the given keys lit (the root darker). Shows from the C or F at/below `from`
  // far enough to fit `to`.
  // ---------------------------------------------------------------- fingering
  // Which finger plays each note of a chord (1 thumb ... 5 little finger), the way piano method books teach it:
  // the outside notes take the thumb and the little finger, and the finger next to the little finger depends on
  // the gap beside it (a 4th or more takes finger 2 in a triad; a step takes finger 4 in a seventh chord).
  // Only close chords (3 or 4 notes, within an octave): wider ones are played many ways.
  let fingerHand = localStorage.getItem('keyfall.thFingers') ?? 'R'; // 'R', 'L' or '' (off)
  function fingersFor(midis, hand) {
    const m = [...new Set(midis)].sort((a, b) => a - b);
    if (!hand || m.length < 2 || m.length > 4 || m[m.length - 1] - m[0] > 12) return null;
    let f;
    if (m.length === 2) f = [1, m[1] - m[0] >= 7 ? 5 : m[1] - m[0] >= 5 ? 4 : 3];
    else if (m.length === 3) f = [1, m[2] - m[1] >= 5 ? 2 : 3, 5];
    else f = [1, 2, m[3] - m[2] <= 2 ? 4 : 3, 5];
    if (hand === 'L') { // mirrored: the little finger on the bottom note
      const g = m.length === 2 ? f.slice().reverse()
        : m.length === 3 ? [5, m[1] - m[0] >= 5 ? 2 : 3, 1]
        : [5, m[1] - m[0] <= 2 ? 4 : 3, 2, 1];
      f = g;
    }
    return new Map(m.map((x, i) => [x, f[i]]));
  }
  // The finger numbers on a hand, for the legend: the silhouette of a right hand seen from above, palm down,
  // fingers pointing away (the left hand is its mirror image), with each finger's number just past its tip.
  function handSvg(hand) {
    const Lh = hand === 'L';
    const X = (x) => (Lh ? 120 - x : x);
    const f2 = (v) => Math.round(v * 10) / 10;
    // [base x, base y, tip x, tip y, width at the base, width at the tip], thumb to little finger
    const F = [[46, 118, 12, 84, 23, 15.5], [47, 80, 41, 22, 16.5, 13.5], [62.5, 76, 62, 10, 17, 14], [78, 80, 81, 18, 16, 13], [92, 90, 99, 44, 14, 11.5]];
    const fingers = F.map(([bx, by, tx, ty, wb, wt]) => {
      bx = X(bx); tx = X(tx);
      const len = Math.hypot(tx - bx, ty - by), dx = (tx - bx) / len, dy = (ty - by) / len, nx = -dy, ny = dx;
      const P = (x, y) => `${f2(x)} ${f2(y)}`;
      const rb = wb / 2, rt = wt / 2, k = (4 / 3) * rt;
      const d = `M${P(bx + nx * rb, by + ny * rb)} L${P(tx + nx * rt, ty + ny * rt)} C${P(tx + nx * rt + dx * k, ty + ny * rt + dy * k)} ${P(tx - nx * rt + dx * k, ty - ny * rt + dy * k)} ${P(tx - nx * rt, ty - ny * rt)} L${P(bx - nx * rb, by - ny * rb)} Z`;
      return { d, num: [tx + dx * (rt + 9.5), ty + dy * (rt + 9.5)] };
    });
    const pts = [[38, 86], [42, 68, 95, 66, 99, 86], [100, 106], [100, 124, 93, 138, 87, 152], [47, 152], [44, 140, 38, 128, 35, 112]];
    let back = `M${X(pts[0][0])} ${pts[0][1]}`;
    for (const q of pts.slice(1)) back += q.length === 2 ? ` L${X(q[0])} ${q[1]}` : ` C${X(q[0])} ${q[1]} ${X(q[2])} ${q[3]} ${X(q[4])} ${q[5]}`;
    back += ' Z';
    const shapes = [back, ...fingers.map((f) => f.d)];
    const gid = 'thHandFill' + hand;
    let s = `<svg class="th-hand" viewBox="-10 -20 140 172" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="152"><stop offset="0.78" stop-color="#8b93a7"/><stop offset="1" stop-color="#8b93a7" stop-opacity="0"/></linearGradient></defs>`;
    s += `<g fill="url(#${gid})">${shapes.map((d) => `<path d="${d}"/>`).join('')}</g>`;
    s += fingers.map((f, i) => `<circle cx="${f2(f.num[0])}" cy="${f2(f.num[1])}" r="9" fill="#4f9dff"/><text x="${f2(f.num[0])}" y="${f2(f.num[1] + 4.6)}" text-anchor="middle" font-size="13.5" font-weight="700" fill="#fff">${i + 1}</text>`).join('');
    return s + '</svg>';
  }
  // The bar above the chord cards: which hand's fingering to show, with the hand to read the numbers by
  function fingerBar() {
    if (G()) return '';
    return `<div class="th-bar th-fbar"><span class="th-dim">Fingers:</span>
      <div class="th-chips">${[['R', 'Right hand'], ['L', 'Left hand'], ['', 'Off']].map(([v, n]) => `<button data-fingers="${v}" class="${v === fingerHand ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${fingerHand ? `<span class="th-fleg">${handSvg(fingerHand)}<span class="th-dim th-small">1 is the thumb, 5 the little finger. The numbers on the keys say which finger presses each one.</span></span>` : ''}</div>`;
  }

  function keys(midis, root, from, to, fingers) {
    const g = G();
    if (g) return g.neckFor(midis, root);
    let lo = from - ((from % 12) >= 5 ? (from % 12) - 5 : from % 12);
    let hi = Math.max(to, lo + 16);
    while (BLACK.has(hi % 12)) hi++;
    const W = 13, H = 46, BW = 8, BH = 28;
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
    const on = new Set(midis);
    const fill = (m) => (m === root ? '#2f7fe8' : on.has(m) ? '#8ab8ff' : null);
    let s = `<svg class="th-keys" viewBox="0 0 ${whites.length * W + 1} ${H + 1}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`;
    whites.forEach((m, i) => { s += `<rect x="${i * W + 0.5}" y="0.5" width="${W - 1}" height="${H}" rx="2" fill="${fill(m) || '#f4f4f1'}" stroke="#0e1016"/>`; });
    whites.forEach((m, i) => {
      if (m + 1 <= hi && BLACK.has((m + 1) % 12)) s += `<rect x="${(i + 1) * W - BW / 2 + 0.5}" y="0.5" width="${BW}" height="${BH}" rx="1.5" fill="${fill(m + 1) || '#1a1c22'}" stroke="#0e1016"/>`;
    });
    // finger numbers: on the white keys near the front, on the black keys near their tip
    if (fingers) for (const [m, f] of fingers) {
      const blk = BLACK.has(m % 12);
      const i = whites.indexOf(blk ? m - 1 : m);
      if (i < 0) continue;
      const cx = blk ? (i + 1) * W + 0.5 : i * W + W / 2, cy = blk ? BH - 6.5 : H - 8;
      s += `<circle cx="${cx}" cy="${cy}" r="5.2" fill="#0e1016" stroke="#fff" stroke-width="0.8"/><text x="${cx}" y="${cy + 2.9}" text-anchor="middle" font-size="8" font-weight="700" fill="#fff">${f}</text>`;
    }
    return s + '</svg>';
  }

  // ---------------------------------------------------------------- playing
  // Everything on this page plays one thing at a time: starting a sound stops whatever was still playing.
  let soundTimers = [];
  function stopSound() {
    soundTimers.forEach(clearTimeout);
    soundTimers = [];
    if (P.Synth.ctx) P.Synth.stopAll();
  }
  function playChord(midis, keep) {
    if (!keep) stopSound();
    P.Synth.ensure();
    midis.forEach((m, i) => soundTimers.push(setTimeout(() => P.Synth.play(m, 1.4, 82), i * 35)));
  }
  function playScale(midis) {
    stopSound();
    P.Synth.ensure();
    midis.forEach((m, i) => soundTimers.push(setTimeout(() => P.Synth.play(m, 0.42, 80), i * 260)));
  }

  // ---------------------------------------------------------------- the page
  let tab = 'scales', mode = 'major', keyName = 'C', family = 'major', rootFilter = 'all';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pretty = (k) => k.replace('#', '♯').replace(/b$/, '♭');

  // ---------------------------------------------------------------- circle of fifths
  // Clockwise each step is a 5th higher and one more sharp (or one fewer flat). Inner ring: each major key's relative minor.
  const CIRCLE_MAJ = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
  const CIRCLE_MIN = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'Eb', 'Bb', 'F', 'C', 'G', 'D'];
  const MAJ_LABEL = { 'F#': 'F♯/G♭' };
  const MIN_LABEL = { Eb: 'E♭m/D♯m' };
  const SIG = ['', '1♯', '2♯', '3♯', '4♯', '5♯', '6♯/6♭', '5♭', '4♭', '3♭', '2♭', '1♭'];
  const MAJOR_T = FAMILIES[0].types[0], MINOR_T = FAMILIES[1].types[0];
  let cIdx = 0, cMinor = false; // the key picked on the circle: position 0-11 and which ring
  let progTimer = [];

  // The six chords around a key on the circle: [ring ('maj'/'min'), position, numeral]
  function circleFamily(i, minor) {
    const L = (i + 11) % 12, R = (i + 1) % 12;
    return minor
      ? [['min', i, 'i'], ['min', L, 'iv'], ['min', R, 'v'], ['maj', i, 'III'], ['maj', L, 'VI'], ['maj', R, 'VII']]
      : [['maj', i, 'I'], ['maj', L, 'IV'], ['maj', R, 'V'], ['min', i, 'vi'], ['min', L, 'ii'], ['min', R, 'iii']];
  }
  const circleChord = (ring, pos) => chord(note(ring === 'maj' ? CIRCLE_MAJ[pos] : CIRCLE_MIN[pos]), ring === 'maj' ? MAJOR_T : MINOR_T);
  const PROGRESSIONS = {
    major: [
      ['I', 'V', 'vi', 'IV', 'The pop progression: found in hundreds of hit songs'],
      ['I', 'IV', 'V', 'I', 'The classic: rock, folk, country, blues'],
      ['vi', 'IV', 'I', 'V', 'The same chords as the pop one, started on the sad chord'],
      ['I', 'vi', 'IV', 'V', '1950s doo-wop and ballads'],
      ['ii', 'V', 'I', 'I', 'The jazz move: walks two steps around the circle home'],
    ],
    minor: [
      ['i', 'VI', 'III', 'VII', 'Epic and emotional: film and pop'],
      ['i', 'iv', 'v', 'i', 'The minor version of the classic'],
      ['i', 'VII', 'VI', 'VII', 'Dark and driving: rock and game music'],
      ['i', 'iv', 'VII', 'III', 'Walks around the circle'],
    ],
  };

  function sector(cx, cy, r0, r1, a0, a1) {
    const pt = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)].map((v) => v.toFixed(2)).join(' ');
    return `M${pt(r1, a0)} A${r1} ${r1} 0 0 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0} ${r0} 0 0 0 ${pt(r0, a0)} Z`;
  }

  function circleSvg() {
    const cx = 230, cy = 230, R3 = 200, R2 = 142, R1 = 90;
    const fam = new Map(circleFamily(cIdx, cMinor).map(([ring, pos, num]) => [ring + pos, num]));
    const home = (cMinor ? 'min' : 'maj') + cIdx;
    let s = `<svg class="th-circle" viewBox="0 0 460 460" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Circle of fifths">`;
    for (let i = 0; i < 12; i++) {
      const a0 = ((i * 30 - 90 - 15) * Math.PI) / 180, a1 = ((i * 30 - 90 + 15) * Math.PI) / 180, am = (a0 + a1) / 2;
      for (const [ring, r0, r1, label] of [['maj', R2, R3, MAJ_LABEL[CIRCLE_MAJ[i]] || pretty(CIRCLE_MAJ[i])], ['min', R1, R2, MIN_LABEL[CIRCLE_MIN[i]] || pretty(CIRCLE_MIN[i]) + 'm']]) {
        const key = ring + i;
        const cls = key === home ? 'home' : fam.has(key) ? 'fam' : '';
        const rm = (r0 + r1) / 2;
        const x = cx + rm * Math.cos(am), y = cy + rm * Math.sin(am);
        const small = label.length > 4;
        s += `<g class="seg ${ring} ${cls}" data-ring="${ring}" data-pos="${i}">
          <path d="${sector(cx, cy, r0, r1, a0, a1)}"/>
          <text x="${x.toFixed(1)}" y="${(y + (fam.has(key) ? -3 : 4)).toFixed(1)}" class="lbl${small ? ' small' : ''}">${esc(label)}</text>
          ${fam.has(key) ? `<text x="${x.toFixed(1)}" y="${(y + 13).toFixed(1)}" class="num">${fam.get(key)}</text>` : ''}
        </g>`;
      }
      // key signature just outside the ring
      const ro = R3 + 14, xo = cx + ro * Math.cos(am), yo = cy + ro * Math.sin(am);
      s += `<text x="${xo.toFixed(1)}" y="${(yo + 4).toFixed(1)}" class="sig">${SIG[i]}</text>`;
    }
    const homeName = cMinor ? (MIN_LABEL[CIRCLE_MIN[cIdx]] || pretty(CIRCLE_MIN[cIdx]) + 'm') : (MAJ_LABEL[CIRCLE_MAJ[cIdx]] || pretty(CIRCLE_MAJ[cIdx]));
    s += `<circle cx="${cx}" cy="${cy}" r="${R1 - 4}" class="hub"/>
      <text x="${cx}" y="${cy - 8}" class="hub-key">${esc(homeName.replace(/m(\/.*)?$/, ''))}</text>
      <text x="${cx}" y="${cy + 14}" class="hub-sub">${cMinor ? 'minor' : 'major'}</text>
      <text x="${cx}" y="${cy + 32}" class="hub-sig">${SIG[cIdx] || 'no ♯ or ♭'}</text>`;
    return s + '</svg>';
  }

  function renderCircle() {
    const fam = circleFamily(cIdx, cMinor);
    const order = cMinor ? ['i', 'iv', 'v', 'III', 'VI', 'VII'] : ['I', 'ii', 'iii', 'IV', 'V', 'vi'];
    const cards = order.map((n) => { const [ring, pos] = fam.find((f) => f[2] === n); const c = circleChord(ring, pos); return chordCard(c, `<span class="th-num">${n}</span>`); }).join('');
    const homeName = esc(cMinor ? pretty(CIRCLE_MIN[cIdx]) + ' minor' : pretty(CIRCLE_MAJ[cIdx]) + ' major');
    const progs = PROGRESSIONS[cMinor ? 'minor' : 'major'].map((p, k) => {
      const names = p.slice(0, 4).map((n) => { const [ring, pos] = fam.find((f) => f[2] === n); return circleChord(ring, pos).symbol; });
      return `<button class="th-prog" data-prog="${k}"><span class="th-prog-nums">${p.slice(0, 4).join(' – ')}</span>
        <span class="th-prog-chords">${names.map(esc).join(' – ')}</span><span class="th-dim">${esc(p[4])}</span></button>`;
    }).join('');
    return `<div class="th-circle-wrap">
      <div class="th-circle-col">${circleSvg()}
        <p class="th-dim th-center">Click any key to make it home and hear it.</p></div>
      <div class="th-explain">
        <h3>The circle of fifths</h3>
        <p><b>What it is:</b> all 12 keys arranged like a clock. The <b>outer ring</b> is the major keys and the <b>inner ring</b> their minor partners. Each partner uses the same notes, just with a different home note. Going one step clockwise adds one ♯ to the key signature; going counter-clockwise adds one ♭.</p>
        <p><b>Why it's useful:</b> keys that sit next to each other share almost all their notes, so their chords sound good together.</p>
        <ol>
          <li><b>Find your song's key</b> and click it. It lights up in the middle.</li>
          <li><b>The lit-up slice</b> is the six chords that belong to that key: the one on each side (<b>IV</b> and <b>V</b>) and the three minor chords underneath (<b>ii</b>, <b>vi</b>, <b>iii</b>). Most songs use mostly these.</li>
          <li><b>Mix and match</b> them to write or work out a progression. Try the buttons below.</li>
          <li><b>Moving one step</b> around the circle sounds smooth and natural. <b>Jumping far</b> across it sounds surprising or dramatic.</li>
        </ol>
        <p class="th-dim">Roman numerals are the chord's step in the key: capitals are major, small letters minor. In ${homeName} they are:</p>
      </div>
    </div>
    <div class="th-grid th-six">${cards}</div>
    <h4 class="th-h">Try a progression in ${homeName}</h4>
    <p class="th-dim">Each button plays four chords in a row. Watch them move around the circle.</p>
    <div class="th-progs">${progs}</div>`;
  }

  function stopProgression() {
    progTimer.forEach(clearTimeout);
    progTimer = [];
    document.querySelectorAll('.th-circle .seg.playing, .th-prog.playing').forEach((el) => el.classList.remove('playing'));
  }
  function playProgression(k, btn) {
    stopProgression();
    const fam = circleFamily(cIdx, cMinor);
    const p = PROGRESSIONS[cMinor ? 'minor' : 'major'][k];
    btn.classList.add('playing');
    p.slice(0, 4).forEach((n, j) => {
      progTimer.push(setTimeout(() => {
        const [ring, pos] = fam.find((f) => f[2] === n);
        document.querySelectorAll('.th-circle .seg.playing').forEach((el) => el.classList.remove('playing'));
        const seg = document.querySelector(`.th-circle .seg[data-ring="${ring}"][data-pos="${pos}"]`);
        if (seg) seg.classList.add('playing');
        playChord(circleChord(ring, pos).midis);
      }, j * 1000));
    });
    progTimer.push(setTimeout(stopProgression, 4000));
  }

  const data = (midis) => `data-play="${midis.join(',')}"`;

  function chordCard(c, extra = '') {
    const g = G();
    if (g) return g.chordCard(c, extra);
    return `<button class="th-card" ${data(c.midis)} title="Play ${esc(c.symbol)}">
      ${extra}<span class="th-sym">${esc(c.symbol)}</span>
      <span class="th-notes">${c.names.map(esc).join(' ')}</span>
      ${keys(c.midis, c.root, c.root, Math.max(...c.midis), fingersFor(c.midis, fingerHand))}
    </button>`;
  }

  function renderScales() {
    const keysList = mode === 'major' ? MAJOR_KEYS : MINOR_KEYS;
    if (!keysList.includes(keyName)) keyName = keysList[0];
    const tonic = note(keyName);
    const notes = scaleOf(tonic, mode === 'major' ? MAJOR : MINOR);
    const base = baseOf(tonic.pc);
    const scaleMidis = (mode === 'major' ? MAJOR : MINOR).map((s) => base + s).concat(base + 12);
    const rel = mode === 'major' ? nameOf(notes[5]) : nameOf(notes[2]);
    const relKey = mode === 'major' ? rel.replace('♯', '#').replace('♭', 'b') : rel.replace('♯', '#').replace('♭', 'b');
    const triads = diatonic(notes, 3, base), sevenths = diatonic(notes, 4, base);
    const other = OTHER_NAME[keyName] ? ` <span class="th-dim">(same as ${OTHER_NAME[keyName]} ${mode})</span>` : '';
    let h = `<div class="th-bar">
      <div class="th-seg" role="radiogroup" aria-label="Major or minor">
        <button data-mode="major" class="${mode === 'major' ? 'on' : ''}">Major</button>
        <button data-mode="minor" class="${mode === 'minor' ? 'on' : ''}">Minor</button>
      </div>
      <div class="th-chips">${keysList.map((k) => `<button data-key="${k}" class="${k === keyName ? 'on' : ''}">${pretty(k)}</button>`).join('')}</div>
    </div>
    <div class="th-scale">
      <div class="th-scale-head">
        <div>
          <h3>${esc(nameOf(tonic))} ${mode}${other}</h3>
          <div class="th-dim">Key signature: ${keySignature(notes)} · Relative ${mode === 'major' ? 'minor' : 'major'}:
            <a href="#" data-rel="${relKey}" data-relmode="${mode === 'major' ? 'minor' : 'major'}">${esc(rel)} ${mode === 'major' ? 'minor' : 'major'}</a></div>
        </div>
        <button class="th-play" ${data(scaleMidis)} data-scale="1">▶ Play scale</button>
      </div>
      <div class="th-degrees">${notes.map((n, i) => `<button ${data([scaleMidis[i]])} title="Play ${esc(nameOf(n))}"><span class="th-deg">${i + 1}</span>${esc(nameOf(n))}</button>`).join('')}</div>
      ${keys(scaleMidis, base, base, base + 12)}
      <p class="th-dim th-steps">${mode === 'major' ? 'Pattern: whole, whole, half, whole, whole, whole, half.' : 'Natural minor pattern: whole, half, whole, whole, half, whole, whole.'}${G() ? ` On the guitar a whole step is two frets, a half step one. <a href="#" data-go="gscales" data-gscale="${mode}" data-gpc="${tonic.pc}">See it up the whole neck →</a>` : ''}</p>
    </div>
    <h4 class="th-h">Chords in ${esc(nameOf(tonic))} ${mode}</h4>
    <p class="th-dim">Built from the scale's own notes, one on each step. Roman numerals show the step: capitals are major, small letters minor, ° diminished.</p>
    <div class="th-grid">${triads.map((c) => chordCard(c, `<span class="th-num">${c.numeral}</span>`)).join('')}</div>
    <h4 class="th-h">Seventh chords in ${esc(nameOf(tonic))} ${mode}</h4>
    <div class="th-grid">${sevenths.map((c) => chordCard(c, `<span class="th-num">${c.numeral}</span>`)).join('')}</div>`;
    if (mode === 'minor') {
      // harmonic minor raises the 7th, which turns v into a major V (and vii into a diminished chord): very common in minor songs
      const hNotes = notes.slice();
      hNotes[6] = above(tonic, 11, 7);
      const hT = diatonic(hNotes, 3, base), h7 = diatonic(hNotes, 4, base);
      h += `<h4 class="th-h">Often borrowed: raised 7th (harmonic minor)</h4>
      <p class="th-dim">Minor songs often raise the 7th note (${esc(nameOf(notes[6]))} → ${esc(nameOf(hNotes[6]))}), which makes the chord on step 5 major. That gives a stronger pull back home.</p>
      <div class="th-grid">${[hT[4], h7[4], hT[6], h7[6]].map((c) => chordCard(c, `<span class="th-num">${c.numeral}</span>`)).join('')}</div>`;
    }
    return h;
  }

  function renderChords() {
    const fam = FAMILIES.find((f) => f.id === family) || FAMILIES[0];
    const roots = rootFilter === 'all' ? ROOTS : ROOTS.filter((r) => nameOf(r) === rootFilter);
    let h = `<div class="th-chords">
      <nav class="th-fams">${FAMILIES.map((f) => `<button data-fam="${f.id}" class="${f.id === fam.id ? 'on' : ''}">${f.name}<span>${f.types.length}</span></button>`).join('')}</nav>
      <div class="th-fam-body">
        <div class="th-bar">
          <span class="th-dim">Root:</span>
          <div class="th-chips">${['all', ...ROOTS.map(nameOf)].map((r) => `<button data-root="${esc(r)}" class="${r === rootFilter ? 'on' : ''}">${r === 'all' ? 'All' : esc(r)}</button>`).join('')}</div>
        </div>
        <h3>${fam.name}</h3>
        <p class="th-dim">${esc(fam.about)}</p>
        ${fingerBar()}`;
    for (const t of fam.types) {
      h += `<div class="th-type"><h4 class="th-h">${esc(t.name)} <span class="th-formula">${esc(t.formula)}</span></h4>
        <p class="th-dim">${esc(t.about)}</p>
        <div class="th-grid">${roots.map((r) => chordCard(chord(r, t))).join('')}</div></div>`;
    }
    return h + '</div></div>';
  }

  // ---------------------------------------------------------------- sections
  // Other files add sections with addTab(id, { render, after, click, onNote, micTargets, key, leave, pianoKeys }).
  const NAV = [
    ['Your song', [['song', 'This song']]],
    ['Learn', [['scales', 'Scales & keys'], ['modes', 'Modes & more scales'], ['chords', 'All chords'], ['inversions', 'Inversions & left hand'],
      ['circle', 'Circle of fifths'], ['intervals', 'Intervals'], ['rhythm', 'Rhythm'], ['markings', 'Markings & symbols']]],
    ['Practice', [['reading', 'Note reading'], ['tap', 'Rhythm tap-along']]],
    ['Train your ear', [['degrees', 'Notes in a key'], ['chordnotes', 'Chord notes'], ['progs', 'Chord progressions'], ['playback', 'Play it back'], ['ear', 'Intervals & chord types']]],
  ];
  // In guitar mode: the guitar's own sections, a note-finding drill, and no piano-only sections
  const NAV_GUITAR = [
    ['Your song', [['song', 'This song']]],
    ['Guitar', [['gneck', 'Notes on the neck'], ['gscales', 'Scale shapes'], ['gshapes', 'Chord shapes up the neck'], ['gtab', 'Reading tab']]],
    ['Learn', [['scales', 'Scales & keys'], ['modes', 'Modes & more scales'], ['chords', 'All chords'],
      ['circle', 'Circle of fifths'], ['intervals', 'Intervals'], ['rhythm', 'Rhythm'], ['markings', 'Markings & symbols']]],
    ['Practice', [['gfind', 'Find the note'], ['reading', 'Note reading'], ['tap', 'Rhythm tap-along']]],
    ['Train your ear', [['degrees', 'Notes in a key'], ['chordnotes', 'Chord notes'], ['progs', 'Chord progressions'], ['playback', 'Play it back'], ['ear', 'Intervals & chord types']]],
  ];
  const nav = () => (G() ? NAV_GUITAR : NAV);
  const EXTRA = {};
  const addTab = (id, impl) => { EXTRA[id] = impl; };
  const BUILT_IN = { scales: renderScales, circle: renderCircle, chords: renderChords };
  let shownTab = null;

  function renderNav() {
    $('thTabs').innerHTML = nav().map(([group, items]) => `<div class="th-nav-group">${esc(group)}</div>` +
      items.map(([id, label]) => `<button data-tab="${id}" role="tab" class="${id === tab ? 'on' : ''}">${esc(label)}</button>`).join('')).join('');
  }

  function render() {
    const body = $('thBody');
    stopProgression();
    if (shownTab && shownTab !== tab && EXTRA[shownTab] && EXTRA[shownTab].leave) EXTRA[shownTab].leave();
    if ((!BUILT_IN[tab] && !EXTRA[tab]) || !nav().some(([, items]) => items.some(([id]) => id === tab))) tab = 'scales';
    shownTab = tab;
    body.innerHTML = BUILT_IN[tab] ? BUILT_IN[tab]() : EXTRA[tab].render();
    if (EXTRA[tab] && EXTRA[tab].after) EXTRA[tab].after(body);
    renderNav();
  }
  // Show a section (from another section's link)
  function go(id) { tab = id; render(); $('theory').scrollTop = 0; }

  function open(show) {
    if (!show) {
      stopProgression();
      if (shownTab && EXTRA[shownTab] && EXTRA[shownTab].leave) EXTRA[shownTab].leave();
      shownTab = null;
    }
    $('theory').classList.toggle('hidden', !show);
    $('theoryBtn').classList.toggle('on', show);
    if (show) {
      const S = P.app && P.app.state;
      if (S && S.playing) P.app.togglePlay();
      if (P.ScorePage && P.ScorePage.open) P.ScorePage.show(false); // one page at a time: Theory or Score
      render();
    }
  }
  const isOpen = () => !$('theory').classList.contains('hidden');

  function wire() {
    $('theoryBtn').onclick = () => { open(!isOpen()); $('theoryBtn').blur(); };
    $('thClose').onclick = () => open(false);
    $('thTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { go(b.dataset.tab); b.blur(); } };
    $('thBody').addEventListener('click', (e) => {
      const x = EXTRA[tab];
      if (x && x.click && x.click(e, e.target.closest('button, a, [data-pc]'))) return;
      const link = e.target.closest('[data-go]');
      if (link) {
        e.preventDefault();
        if (link.dataset.gokey) { mode = link.dataset.gomode; keyName = link.dataset.gokey; }
        if (link.dataset.gscale && P.TheoryGuitar) P.TheoryGuitar.pickScale(link.dataset.gscale, +link.dataset.gpc);
        go(link.dataset.go);
        return;
      }
      const seg = e.target.closest('.th-circle .seg');
      if (seg) { // a key on the circle: make it home and hear its chord
        cIdx = +seg.dataset.pos;
        cMinor = seg.dataset.ring === 'min';
        render(); // (also stops a progression that was playing)
        playChord(circleChord(seg.dataset.ring, cIdx).midis);
        return;
      }
      const t = e.target.closest('button, a');
      if (!t) return;
      if (t.dataset.prog) { playProgression(+t.dataset.prog, t); return; }
      if (t.dataset.rel) { e.preventDefault(); mode = t.dataset.relmode; keyName = t.dataset.rel; render(); return; }
      if (t.dataset.mode) { mode = t.dataset.mode; render(); return; }
      if (t.dataset.key) { keyName = t.dataset.key; render(); return; }
      if (t.dataset.fam) { family = t.dataset.fam; render(); $('theory').scrollTop = 0; return; }
      if (t.dataset.root) { rootFilter = t.dataset.root; render(); return; }
      if (t.dataset.fingers != null) { fingerHand = t.dataset.fingers; localStorage.setItem('keyfall.thFingers', fingerHand); render(); return; }
      if (t.dataset.play) {
        const midis = t.dataset.play.split(',').map(Number);
        stopProgression();
        if (t.dataset.scale) playScale(midis); else playChord(midis);
      }
    });
    window.addEventListener('keydown', (e) => {
      if (!isOpen()) return;
      const x = EXTRA[tab];
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); open(false); return; }
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (!typing && x && x.key && x.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      // the practice sections let the computer-keyboard piano through (A W S E D F T G Y H U J K O L P ; ' and Z/X for octaves)
      if (!typing && x && x.pianoKeys && !e.ctrlKey && !e.metaKey && !e.altKey && /^(Key[ASDFGHJKLWETYUOPZX]|Semicolon|Quote)$/.test(e.code)) return;
      e.stopImmediatePropagation(); // no song shortcuts (space, arrows...) while this page is open
    }, true);
  }

  // Notes played on the piano while this page is open go to the section showing (the song doesn't hear them)
  function onNote(midi, source) {
    if (!isOpen()) return false;
    const x = EXTRA[tab];
    if (x && x.onNote) x.onNote(midi, source);
    return true;
  }
  // What the microphone should listen for while this page is open (null: the page is closed)
  function micTargets() {
    if (!isOpen()) return null;
    const x = EXTRA[tab];
    return (x && x.micTargets && x.micTargets()) || [];
  }

  P.Theory = {
    wire, open, go, addTab, onNote, micTargets, render,
    get isOpen() { return isOpen(); },
    get tab() { return tab; },
    // shared pieces for the other theory files
    lib: { stopSound, baseOf, LETTERS, NAT, ACC, BLACK, ROOTS, FAMILIES, MAJOR, MINOR, ROMAN, note, nameOf, above, chord, symbolOf, scaleOf, diatonic, keySignature, keys, fingersFor, fingerBar, get fingerHand() { return fingerHand; }, playChord, playScale, chordCard, data, esc, pretty },
    _test: { chord, scaleOf, note, diatonic, FAMILIES, ROOTS, MAJOR, MINOR, nameOf, keySignature },
  };
})();
