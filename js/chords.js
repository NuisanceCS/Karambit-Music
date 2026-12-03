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
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const INVERSION = { 1: '1st inversion', 2: '2nd inversion', 3: '3rd inversion' };

  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  // notes: array of {midi, name?}. Returns null if it isn't a recognisable chord (needs 3+ different notes).
  P.chordName = function (notes) {
    if (!notes || notes.length < 3) return null;
    const spelled = {};
    for (const n of notes) if (n.name) spelled[n.midi % 12] = n.name.replace(/-?\d+$/, '');
    const pcs = [...new Set(notes.map((n) => n.midi % 12))].sort((a, b) => a - b);
    if (pcs.length < 3) return null;
    const bassPc = Math.min(...notes.map((n) => n.midi)) % 12;
    const useFlats = Object.values(spelled).some((s) => s.includes('b'));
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
    if (bassPc !== best.root) {
      symbol += '/' + nm(bassPc);
      const chordTones = best.tpl.filter((x) => x !== 2 && x !== 5 && x !== 9); // 3rd/5th/7th decide the inversion name
      const pos = chordTones.indexOf((bassPc - best.root + 12) % 12);
      full += pos > 0 && INVERSION[pos] ? `, ${INVERSION[pos]}` : `, ${nm(bassPc)} in the bass`;
    }
    return { symbol, full };
  };
})();
