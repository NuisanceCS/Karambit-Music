// Difficulty: an easier version of a piano song without changing it. The notes left out become "ghosts":
// drawn faintly, never waited for or scored, and silent unless "Hear ghosts" is on.
//   easy:   right hand: the top note of each chord, no very fast notes (grace notes, trills)
//           left hand:  one bass note on the strong beats (beat 1, and the middle of the bar)
//   hard:   right hand: the top two notes of each chord, no grace notes
//           left hand:  the bass note and the chord's root (or its top note)
//   medium: right hand: the top note, with one more under chords held a beat or longer; no grace notes
//           left hand:  one bass note on every beat
//   full:   everything
(function () {
  const P = window.PIANO;

  // notes that start together (within 40 ms), in time order
  function groups(notes) {
    const out = [];
    let cur = null;
    for (const n of notes) {
      if (cur && n.start - cur.start < 0.04) cur.notes.push(n);
      else { cur = { start: n.start, notes: [n] }; out.push(cur); }
    }
    for (const g of out) g.notes.sort((a, b) => a.midi - b.midi);
    return out;
  }

  // the song's beat at time t: { bar, beat (fractional), beats, barStart, beatLen }
  function beatInfo(song) {
    const beats = song.beats || parseInt((song.info && song.info.time) || '4', 10) || 4;
    const bars = song.bars && song.bars.length ? song.bars : null;
    const fallback = song.beatSec || 0.6;
    return (t) => {
      if (!bars) return { bar: Math.floor(t / (fallback * beats)), beat: (t / fallback) % beats, beats, beatLen: fallback };
      let lo = 0, hi = bars.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bars[mid] <= t + 1e-6) lo = mid; else hi = mid - 1; }
      const start = bars[lo];
      const len = bars[lo + 1] != null ? bars[lo + 1] - start : (lo > 0 ? start - bars[lo - 1] : fallback * beats);
      return { bar: lo, beat: ((t - start) / len) * beats, beats, beatLen: len / beats };
    };
  }

  // the chord's root among the notes of a left-hand group, if they make a chord
  function rootOf(ns) {
    if (ns.length < 3 || !P.chordName) return null;
    const c = P.chordName(ns);
    if (!c || c.rootPc == null) return null;
    return ns.find((n) => n.midi % 12 === c.rootPc && n !== ns[0]) || null;
  }

  function mark(song, level) {
    for (const n of song.notes) n.ghost = false;
    if (!level || level === 'full') return 0;
    const at = beatInfo(song);
    const easy = level === 'easy', medium = level === 'medium';
    let count = 0;
    const ghost = (n) => { if (!n.ghost) { n.ghost = true; count++; } };

    // right hand: chords thinned from the bottom (the tune is on top), and the very short notes left out
    const R = song.notes.filter((n) => n.hand === 'R');
    for (const g of groups(R)) {
      const b = at(g.start).beatLen;
      const top = g.notes[g.notes.length - 1];
      // (Medium keeps a second note only under a chord held for a beat or more)
      const two = !easy && (!medium || top.dur >= b * 0.95);
      const keep = g.notes.slice(two ? -2 : -1);
      for (const n of g.notes) if (!keep.includes(n)) ghost(n);
      // grace notes and trills (and in Easy, anything faster than a 16th note)
      for (const n of keep) if (n.dur < b * (easy ? 0.2 : 0.12)) ghost(n);
    }

    // left hand
    const L = song.notes.filter((n) => n.hand === 'L');
    const gl = groups(L);
    if (level === 'hard') { // every chord keeps its bass note and its root
      for (const g of gl) {
        if (g.notes.length <= 2) continue;
        const keep = [g.notes[0], rootOf(g.notes) || g.notes[g.notes.length - 1]];
        for (const n of g.notes) if (!keep.includes(n)) ghost(n);
      }
      return count;
    }
    // One bass note per span of the bar. Medium: every beat. Easy: the strong beats split the bar
    // (4/4: beats 1 and 3; 6/8: 1 and 4; 3/4: just 1). In each span, the lowest note played right at its start,
    // else the first bass note in it.
    const spans = new Map();
    for (const g of gl) {
      const b = at(g.start);
      const size = medium ? 1 : b.beats % 2 === 0 && b.beats >= 4 ? b.beats / 2 : b.beats;
      const pos = b.beat + 0.05;
      const key = b.bar + ':' + Math.floor(pos / size);
      if (!spans.has(key)) spans.set(key, []);
      spans.get(key).push({ g, onBeat: pos % size < (medium ? 0.15 : 1) });
    }
    for (const list of spans.values()) {
      const onBeat = list.filter((x) => x.onBeat);
      const pick = onBeat.length
        ? onBeat.map((x) => x.g.notes[0]).reduce((a, n) => (n.midi < a.midi ? n : a))
        : list[0].g.notes[0];
      for (const x of list) for (const n of x.g.notes) if (n !== pick) ghost(n);
    }
    return count;
  }

  P.Difficulty = { mark };
})();
