// Transposing: a song moved up or down by semitones, and/or written with another key signature.
// A setting is { semis, fifths }: semis moves every note; fifths (sharps +, flats -) is the key signature to write
// it in (null: the usual one for where the notes now are). The notes keep their spelling relationships when the
// signature fits the move (G major up 2 is A major: every note moves the same steps along the circle of fifths);
// a signature that doesn't fit the notes (the same notes "in D major" instead of G) respells each note by the new key.
(function () {
  const P = window.PIANO;
  const mod = (a, n) => ((a % n) + n) % n;
  // a note's place on the line of fifths: F -1, C 0, G 1, D 2, A 3, E 4, B 5; a sharp adds 7, a flat takes 7
  const STEP_POS = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
  const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const STEPS = 'FCGDAEB';
  const spell = (p) => ({ step: STEPS[mod(p + 1, 7)], alter: Math.floor((p + 1) / 7) });
  const pcOfPos = (p) => mod(7 * p, 12);
  // how a pitch class is usually written in key f: its own notes, then flat 3rd, 6th and 7th, sharp 4th
  // (in a minor key the raised 6th and 7th as sharps)
  function windowPos(pc, f, minor) {
    const lo = f - (minor ? 3 : 4);
    for (let p = lo; p < lo + 12; p++) if (pcOfPos(p) === pc) return p;
    return 0;
  }
  const MAJ_NAMES = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
  const MIN_NAMES = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];
  const keyName = (f, minor) => (minor ? MIN_NAMES : MAJ_NAMES)[Math.max(-7, Math.min(7, f)) + 7] + (minor ? ' minor' : ' major');
  const sigText = (f) => (f === 0 ? 'no sharps or flats' : Math.abs(f) + (f > 0 ? '♯' : '♭'));
  const norm = (f) => (f > 7 ? f - 12 : f < -7 ? f + 12 : f);

  // The usual key signature after moving key f0 by semis: the one with the fewest sharps or flats (flats on a tie)
  function defaultKey(f0, semis) {
    const k = mod(7 * semis, 12);
    let best = null;
    for (const c of [f0 + k - 24, f0 + k - 12, f0 + k, f0 + k + 12]) {
      if (Math.abs(c) > 7) continue;
      if (best == null || Math.abs(c) < Math.abs(best) || (Math.abs(c) === Math.abs(best) && c < 0)) best = c;
    }
    return best;
  }

  // The song's key: { fifths, minor }, as Karambit names it (the sheet music's own key signature when it fits
  // the notes, else worked out from them; a chord sheet's from its chords)
  function keyOf(song) {
    const notes = song.chordOnly
      ? (song.chordList || []).flatMap((c) => (c.chord ? c.chord.pcs.map((pc) => ({ midi: 60 + pc, dur: c.dur })) : []))
      : song.notes;
    const k = P.songKey && notes && notes.length ? P.songKey({ ...song, notes }) : null;
    if (k) return { fifths: k.fifths, minor: k.minor };
    const m = song.xml && /<fifths>\s*(-?\d+)\s*<\/fifths>/.exec(song.xml);
    return { fifths: m ? Math.max(-7, Math.min(7, +m[1])) : 0, minor: false };
  }

  // The plan for a setting: from key f0 to f1, moving semis. shift: the signature fits the move
  function plan(key, setting) {
    const semis = (setting && setting.semis) || 0;
    const f1 = setting && setting.fifths != null ? setting.fifths : defaultKey(key.fifths, semis);
    const d = f1 - key.fifths;
    // minor: the key named major or minor (a minor key and its relative major share a key signature)
    const minor = setting && setting.minor != null ? !!setting.minor : key.minor;
    return { semis, f0: key.fifths, f1, d, minor, modeSet: !!(setting && setting.minor != null), shift: mod(7 * d, 12) === mod(semis, 12) };
  }
  // A note's new spelling: its line-of-fifths place p and midi number moved by the plan, in local key kf
  function respell(pl, p, midi, kf, minor) {
    let q = pl.shift ? p + pl.d : windowPos(mod(midi + pl.semis, 12), kf, minor);
    if (Math.abs(spell(q).alter) > 2) q = windowPos(mod(midi + pl.semis, 12), kf, minor); // no triple sharps
    return q;
  }

  // ---------------------------------------------------------------- MusicXML
  function transposeXml(xml, pl) {
    let kf = pl.f1, minor = pl.minor;
    // moved, every key signature written in the file moves as far as the notes do; the first one written is the
    // song's main key (a MIDI file's sheet music can carry a signature that isn't quite the song's real key)
    const first = /<fifths>\s*(-?\d+)\s*<\/fifths>/.exec(xml);
    const kd = pl.d;
    return xml.replace(/<key\b[^>]*>[\s\S]*?<\/key>|<pitch>[\s\S]*?<\/pitch>|<harmony\b[^>]*>[\s\S]*?<\/harmony>|<accidental\b[^>]*\/>|<accidental\b[^>]*>[\s\S]*?<\/accidental>|<fret>\s*\d+\s*<\/fret>/g, (el) => {
      if (el.startsWith('<accidental')) return ''; // (the sheet music works out its own accidentals for the new notes)
      if (el.startsWith('<fret')) {
        // a tab staff in the sheet music: the same string, moved by the semitones (an octave up where it would go below the nut)
        let f = +/\d+/.exec(el)[0] + pl.semis;
        while (f < 0) f += 12;
        return `<fret>${f}</fret>`;
      }
      if (el.startsWith('<key')) {
        const m = /<fifths>\s*(-?\d+)\s*<\/fifths>/.exec(el);
        if (!m) return el;
        const old = +m[1], main = !first || old === +first[1]; // (the song's main key, as opposed to a key change in it)
        // the main key takes the key chosen; the song's other keys move as far as the notes do (written
        // differently but not moved, they stay as they were)
        kf = main ? pl.f1 : pl.shift ? norm(old + kd) : old;
        minor = main && pl.modeSet ? pl.minor : /<mode>\s*minor/.test(el);
        let out = el.replace(m[0], `<fifths>${kf}</fifths>`);
        if (main && pl.modeSet) out = /<mode>/.test(out) ? out.replace(/<mode>[^<]*<\/mode>/, `<mode>${minor ? 'minor' : 'major'}</mode>`) : out.replace(`<fifths>${kf}</fifths>`, `<fifths>${kf}</fifths><mode>${minor ? 'minor' : 'major'}</mode>`);
        return out;
      }
      if (el.startsWith('<pitch')) {
        const step = (/<step>\s*([A-G])\s*<\/step>/.exec(el) || [])[1];
        const oct = +((/<octave>\s*(-?\d+)\s*<\/octave>/.exec(el) || [])[1]);
        if (!step || isNaN(oct)) return el;
        const alter = Math.round(+((/<alter>\s*(-?[\d.]+)\s*<\/alter>/.exec(el) || [])[1] || 0));
        const midi = 12 * (oct + 1) + STEP_PC[step] + alter;
        const s = spell(respell(pl, STEP_POS[step] + 7 * alter, midi, kf, minor));
        const nm = midi + pl.semis;
        const o = Math.round((nm - STEP_PC[s.step] - s.alter) / 12) - 1;
        return `<pitch><step>${s.step}</step>${s.alter ? `<alter>${s.alter}</alter>` : ''}<octave>${o}</octave></pitch>`;
      }
      // a chord symbol: its root and bass note
      return el.replace(/<(root|bass)-step>\s*([A-G])\s*<\/\1-step>(\s*<\1-alter>\s*(-?[\d.]+)\s*<\/\1-alter>)?/g, (all, which, step, _a, alt) => {
        const alter = Math.round(+(alt || 0));
        const midi = 60 + STEP_PC[step] + alter;
        const s = spell(respell(pl, STEP_POS[step] + 7 * alter, midi, kf, minor));
        return `<${which}-step>${s.step}</${which}-step>` + (s.alter ? `<${which}-alter>${s.alter}</${which}-alter>` : '');
      });
    });
  }

  // ---------------------------------------------------------------- chord names (chord sheets)
  function transposeChordName(name, pl) {
    const m = /^([A-G])([#b♯♭]?)([^/]*)(?:\/([A-G])([#b♯♭]?))?$/.exec(String(name).trim());
    if (!m) return name;
    const acc = (a) => (a === '#' || a === '♯' ? 1 : a === 'b' || a === '♭' ? -1 : 0);
    const one = (step, a) => {
      const alter = acc(a);
      const s = spell(respell(pl, STEP_POS[step] + 7 * alter, 60 + STEP_PC[step] + alter, pl.f1, pl.minor));
      return s.step + (s.alter > 0 ? '#'.repeat(s.alter) : 'b'.repeat(-s.alter));
    };
    return one(m[1], m[2]) + m[3] + (m[4] ? '/' + one(m[4], m[5]) : '');
  }

  // ---------------------------------------------------------------- the song
  // A copy of the song, moved by the setting (the song itself when there's nothing to do)
  function apply(song, setting) {
    if (!setting || (!setting.semis && setting.fifths == null && setting.minor == null)) return song;
    const key = keyOf(song);
    const pl = plan(key, setting);
    if (!pl.semis && pl.f1 === pl.f0 && pl.minor === key.minor) return song;
    const t = { ...song };
    t.transpose = { semis: pl.semis, fifths: pl.f1, minor: pl.minor, from: key, to: { fifths: pl.f1, minor: pl.minor } };
    t.original = song;
    if (song.notes) t.notes = song.notes.map((n) => {
      if (!pl.semis) return n;
      const c = { ...n, midi: n.midi + pl.semis };
      delete c.fret; // (moved notes are found new places on the neck)
      return c;
    });
    if (song.ghosts) t.ghosts = null;
    if (pl.semis) t.muted = null;
    if (song.chordList) t.chordList = song.chordList.map((c) => {
      const name = transposeChordName(c.name, pl);
      return { ...c, name, chord: P.Guitar.parseChord(name) || c.chord };
    });
    // keyChosen: the key is the one picked, so Karambit names it that (chord numbers count from it)
    t.info = { ...(song.info || {}), keyFifths: pl.f1, keyMode: pl.minor ? 'minor' : 'major', key: keyName(pl.f1, pl.minor), keyChosen: true, keyChanges: (song.info || {}).keyChanges };
    if (song.xml) t.xml = transposeXml(song.xml, pl);
    if (song.applyLyrics) {
      // the words are edited on the original, then its new sheet music is moved again
      t.applyLyrics = (items) => {
        song.applyLyrics(items);
        for (const k of ['lyricItems', 'lyrics', 'lyricLines']) t[k] = song[k];
        if (song.xml) t.xml = transposeXml(song.xml, pl);
      };
    }
    return t;
  }

  // What a setting does, for the Key panel: the original key and the new one
  function describe(song, setting) {
    const key = keyOf(song);
    const pl = plan(key, setting);
    return { from: key, f1: pl.f1, minor: pl.minor, semis: pl.semis, shift: pl.shift, name: keyName(pl.f1, pl.minor), fromName: keyName(key.fifths, key.minor) };
  }

  P.Transpose = { apply, describe, keyOf, keyName, sigText, defaultKey, transposeXml, transposeChordName, plan };
})();
