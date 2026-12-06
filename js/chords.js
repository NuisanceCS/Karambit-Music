// Names a set of notes as a chord, e.g. [60, 64, 67] -> { symbol: "C", full: "C major" }.
(function () {
  const P = (window.PIANO = window.PIANO || {});

  // [symbol suffix, quality name, intervals above the root]. Earlier = preferred when several fit.
  const TEMPLATES = [
    ['', 'major', [0, 4, 7]],
    ['m', 'minor', [0, 3, 7]],
    ['7', 'dominant 7th', [0, 4, 7, 10]],
    ['maj7', 'major 7th', [0, 4, 7, 11]],
    ['m7', 'minor 7th', [0, 3, 7, 10]],
    ['dim', 'diminished', [0, 3, 6]],
    ['aug', 'augmented', [0, 4, 8]],
    ['sus4', 'suspended 4th', [0, 5, 7]],
    ['sus2', 'suspended 2nd', [0, 2, 7]],
    ['6', 'major 6th', [0, 4, 7, 9]],
    ['m6', 'minor 6th', [0, 3, 7, 9]],
    ['m7b5', 'half-diminished 7th', [0, 3, 6, 10]],
    ['dim7', 'diminished 7th', [0, 3, 6, 9]],
    ['mMaj7', 'minor-major 7th', [0, 3, 7, 11]],
    ['7sus4', 'dominant 7th sus4', [0, 5, 7, 10]],
    ['add9', 'major add 9', [0, 2, 4, 7]],
    ['madd9', 'minor add 9', [0, 2, 3, 7]],
    ['9', 'dominant 9th', [0, 2, 4, 7, 10]],
    ['maj9', 'major 9th', [0, 2, 4, 7, 11]],
    ['m9', 'minor 9th', [0, 2, 3, 7, 10]],
  ];
  P.CHORD_TEMPLATES = TEMPLATES; // also used to read chord names like "Am7" in chord sheets
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const INVERSION = { 1: '1st inversion', 2: '2nd inversion', 3: '3rd inversion' };

  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  // notes: array of {midi, name?}. Returns null if it isn't a recognisable chord (needs 3+ different notes).
  // preferFlats: for notes with no spelling of their own (MIDI), name black keys as flats (E♭, not D♯).
  P.chordName = function (notes, preferFlats) {
    if (!notes || notes.length < 3) return null;
    const spelled = {};
    for (const n of notes) if (n.name) spelled[n.midi % 12] = n.name.replace(/-?\d+$/, '');
    const pcs = [...new Set(notes.map((n) => n.midi % 12))].sort((a, b) => a - b);
    if (pcs.length < 3) return null;
    const bassPc = Math.min(...notes.map((n) => n.midi)) % 12;
    const names = Object.values(spelled);
    const useFlats = names.length ? names.some((s) => s.includes('b')) : !!preferFlats;
    const nm = (pc) => spelled[pc] || (useFlats ? FLAT : SHARP)[pc];

    let best = null;
    for (const root of pcs) {
      const iv = pcs.map((p) => (p - root + 12) % 12).sort((a, b) => a - b);
      TEMPLATES.forEach(([sym, quality, tpl], order) => {
        let fit = null;
        if (same(iv, tpl)) fit = 0;
        else if (tpl.length >= 4 && tpl.includes(7) && same(iv, tpl.filter((x) => x !== 7))) fit = 1; // 5th left out
        if (fit == null) return;
        const score = fit * 100 + (root === bassPc ? 0 : 10) + order;
        if (!best || score < best.score) best = { score, root, sym, quality, tpl };
      });
    }
    if (!best) return null;
    const root = nm(best.root);
    let symbol = root + best.sym;
    let full = `${root} ${best.quality}`;
    // A bass note with no spelling of its own is named from the chord: Cm's 3rd is E♭, not D♯
    const bassName = () => {
      if (spelled[bassPc]) return spelled[bassPc];
      const iv = (bassPc - best.root + 12) % 12;
      const deg = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: best.sym.startsWith('aug') || best.sym === '7#5' ? 4 : 5, 9: best.sym === 'dim7' ? 6 : 5, 10: 6, 11: 6 }[iv];
      const LET = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11];
      const li = (LET.indexOf(root[0]) + deg) % 7;
      const acc = ((bassPc - NAT[li] + 18) % 12) - 6;
      return Math.abs(acc) > 1 ? nm(bassPc) : LET[li] + (acc > 0 ? '#' : acc < 0 ? 'b' : '');
    };
    if (bassPc !== best.root) {
      symbol += '/' + bassName();
      const chordTones = best.tpl.filter((x) => x !== 2 && x !== 5 && x !== 9); // 3rd/5th/7th decide the inversion name
      const pos = chordTones.indexOf((bassPc - best.root + 12) % 12);
      full += pos > 0 && INVERSION[pos] ? `, ${INVERSION[pos]}` : `, ${bassName()} in the bass`;
    }
    return { symbol, full, rootPc: best.root, sym: best.sym, bassPc };
  };

  // ---------------------------------------------------------------- the song's key
  // Krumhansl-Kessler profiles: how much each note of the scale tends to be heard in a major / minor key
  const KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const MAJ_NAMES = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
  const MIN_NAMES = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
  const pretty = (n) => n.replace('#', '♯').replace(/b$/, '♭');
  function corr(hist, prof, t) {
    const mh = hist.reduce((a, b) => a + b, 0) / 12, mp = prof.reduce((a, b) => a + b, 0) / 12;
    let num = 0, dh = 0, dp = 0;
    for (let i = 0; i < 12; i++) {
      const h = hist[(i + t) % 12] - mh, p = prof[i] - mp;
      num += h * p; dh += h * h; dp += p * p;
    }
    return dh && dp ? num / Math.sqrt(dh * dp) : 0;
  }
  // The key signature (sharps +, flats -) of a major key on pitch class pc, with as few accidentals as possible
  function fifthsOf(pc, preferFlats) {
    let best = null;
    for (let f = -7; f <= 7; f++) {
      if (((f * 7) % 12 + 12) % 12 !== pc) continue;
      if (best == null || Math.abs(f) < Math.abs(best) || (Math.abs(f) === Math.abs(best) && (preferFlats ? f < 0 : f > 0))) best = f;
    }
    return best;
  }
  function makeKey(fifths, minor, guessed) {
    const majorPc = ((fifths * 7) % 12 + 12) % 12;
    const tonic = minor ? (majorPc + 9) % 12 : majorPc;
    const tonicName = pretty((minor ? MIN_NAMES : MAJ_NAMES)[fifths + 7]);
    return { tonic, minor, fifths, tonicName, name: tonicName + (minor ? ' minor' : ' major'), guessed };
  }
  // The song's key: { tonic (pitch class), minor, fifths, tonicName, name, guessed }.
  // Sheet music's own key signature is trusted; MIDI files often carry a wrong default (C major),
  // so theirs is only used when the notes agree with it. Without one, it is worked out from the notes.
  P.songKey = function (song) {
    if (!song || !song.notes || !song.notes.length) return null;
    const hist = new Array(12).fill(0);
    for (const n of song.notes) hist[n.midi % 12] += Math.min(2, n.dur) + 0.05;
    const score = (pc, minor) => corr(hist, minor ? KK_MIN : KK_MAJ, pc);
    let best = null;
    for (let pc = 0; pc < 12; pc++) for (const minor of [false, true]) {
      const s = score(pc, minor);
      if (!best || s > best.s) best = { pc, minor, s };
    }
    const info = song.info || {};
    // a key picked in Karambit (the Key panel) is the key, whatever the notes suggest
    if (info.keyChosen && info.keyFifths != null) return makeKey(Math.max(-7, Math.min(7, info.keyFifths)), info.keyMode === 'minor', false);
    if (info.keyFifths != null) {
      const f = Math.max(-7, Math.min(7, info.keyFifths));
      const majorPc = ((f * 7) % 12 + 12) % 12, minorPc = (majorPc + 9) % 12;
      const minor = info.keyMode === 'minor' ? true : info.keyMode === 'major' ? false : score(minorPc, true) > score(majorPc, false);
      const fileScore = score(minor ? minorPc : majorPc, minor);
      const trusted = (song.xml && !song.autoSheet) || fileScore > best.s - 0.1;
      if (trusted) return makeKey(f, minor, !info.keyMode);
    }
    const f = fifthsOf(best.minor ? (best.pc + 3) % 12 : best.pc, best.minor);
    return makeKey(f, best.minor, true);
  };

  // ---------------------------------------------------------------- Roman numerals
  // A chord's step in the key, e.g. G7 in C major -> "V7", Am -> "vi", D in C major -> "V/V".
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  // [step, accidental] for each number of half steps above the home note
  const MAJ_DEG = [[0, ''], [1, '♭'], [1, ''], [2, '♭'], [2, ''], [3, ''], [3, '♯'], [4, ''], [5, '♭'], [5, ''], [6, '♭'], [6, '']];
  const MIN_DEG = [[0, ''], [1, '♭'], [1, ''], [2, ''], [2, '♯'], [3, ''], [3, '♯'], [4, ''], [5, ''], [5, '♯'], [6, ''], [6, '']];
  // the plain three-note chord on each step of the key: M major, m minor, d diminished
  const MAJ_Q = { 0: 'M', 2: 'm', 4: 'm', 5: 'M', 7: 'M', 9: 'm', 11: 'd' };
  const MIN_Q = { 0: 'm', 2: 'd', 3: 'M', 5: 'm', 7: 'm', 8: 'M', 10: 'M' };
  const LOW = /^(m|m6|m7|m9|madd9|mMaj7|dim|dim7|m7b5)$/;
  const SUF = { m: '', m7: '7', m6: '6', m9: '9', madd9: 'add9', dim: '°', dim7: '°7', m7b5: 'ø7', aug: '+', mMaj7: '(maj7)' };
  const stepName = (semis, minor, low) => { const [d, acc] = (minor ? MIN_DEG : MAJ_DEG)[semis]; const r = ROMAN[d]; return acc + (low ? r.toLowerCase() : r); };
  P.romanFor = function (chord, key) {
    if (!chord || chord.rootPc == null || !key) return '';
    const semis = (chord.rootPc - key.tonic + 12) % 12;
    const Q = key.minor ? MIN_Q : MAJ_Q;
    const sym = chord.sym;
    // A major chord or dominant 7th a 5th above another chord of the key, that isn't itself that key's chord there: "V of" it
    const dom = sym === '7' || sym === '9';
    if ((sym === '' || dom) && (dom ? semis !== 7 : Q[semis] !== 'M')) {
      const target = (semis + 5) % 12;
      if (target !== 0 && (Q[target] === 'M' || Q[target] === 'm') && (semis !== 0 || dom)) {
        return 'V' + (dom ? sym : '') + '/' + stepName(target, key.minor, Q[target] === 'm');
      }
    }
    // a power chord (root and 5th, no 3rd): just the step, in the case of the key's own chord there
    // (the 5th of a minor key as V, like the major chord usually played there)
    if (sym === '5') return stepName(semis, key.minor, semis !== 7 && (Q[semis] === 'm' || Q[semis] === 'd'));
    const suf = sym in SUF ? SUF[sym] : sym;
    return stepName(semis, key.minor, LOW.test(sym)) + suf;
  };
})();
