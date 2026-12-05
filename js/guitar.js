// Guitar: tunings, working out where on the neck to play each note, chord shapes for any tuning,
// chord sheets (chords over lyrics, ChordPro) and strum patterns.
// Strings are numbered like tab: 1 = the highest (thinnest) string, 6 = the lowest.
// A tuning is a list of open-string pitches (MIDI), lowest string first.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  const TUNINGS = [
    { id: 'std', name: 'Standard', notes: [40, 45, 50, 55, 59, 64] },
    { id: 'dropd', name: 'Drop D', notes: [38, 45, 50, 55, 59, 64] },
    { id: 'half', name: 'Half step down', notes: [39, 44, 49, 54, 58, 63] },
    { id: 'whole', name: 'Whole step down (D standard)', notes: [38, 43, 48, 53, 57, 62] },
    { id: 'dropcs', name: 'Drop C♯', notes: [37, 44, 49, 54, 58, 63] },
    { id: 'dropc', name: 'Drop C', notes: [36, 43, 48, 53, 57, 62] },
    { id: 'dropb', name: 'Drop B', notes: [35, 42, 47, 52, 56, 61] },
    { id: 'dadgad', name: 'DADGAD', notes: [38, 45, 50, 55, 57, 62] },
    { id: 'openg', name: 'Open G', notes: [38, 43, 50, 55, 59, 62] },
    { id: 'opend', name: 'Open D', notes: [38, 45, 50, 54, 57, 62] },
    { id: 'opene', name: 'Open E', notes: [40, 47, 52, 56, 59, 64] },
    { id: 'openc', name: 'Open C', notes: [36, 43, 48, 55, 60, 64] },
  ];
  const pcName = (pc, flats) => (flats ? FLAT : SHARP)[((pc % 12) + 12) % 12];
  const nice = (s) => s.replace('#', '♯').replace(/([A-G])b/, '$1♭');
  // "E A D G B E" (low to high), the way guitarists write tunings
  // "E A D G B E" (low to high), the way guitarists write tunings: flats for the tuned-down ones (E♭ A♭ D♭...)
  const tuningLetters = (t) => {
    const flats = t.filter((m) => [1, 3, 6, 8, 10].includes(m % 12)).length >= 3;
    return t.map((m) => nice(pcName(m, flats))).join(' ');
  };
  function tuningName(t) {
    const k = TUNINGS.find((x) => x.notes.length === t.length && x.notes.every((m, i) => m === t[i]));
    return k ? k.name : 'Custom';
  }
  const sameTuning = (a, b) => !!a && !!b && a.length === b.length && a.every((m, i) => m === b[i]);
  // string number (1 = highest) <-> index into the tuning (0 = lowest)
  const idxOf = (str, t) => t.length - str;
  const strOf = (idx, t) => t.length - idx;

  // ---------------------------------------------------------------- where to play each note
  // Every group of notes that start together gets strings and frets; a path through the song is chosen
  // that keeps the hand still and low on the neck, with chords inside a stretch of 4 frets.
  function fingerNotes(notes, tuning, capo, maxFret) {
    const lo = tuning[0] + capo, hi = Math.max(...tuning) + maxFret;
    const out = [];
    const groups = [];
    for (const n of notes) {
      let m = n.midi;
      while (m < lo) m += 12;
      while (m > hi) m -= 12;
      const g = groups[groups.length - 1];
      const x = { ...n, midi: m, str: undefined, fret: undefined };
      if (m !== n.midi) delete x.name;
      if (g && Math.abs(g.time - n.start) < 0.03) g.notes.push(x);
      else groups.push({ time: n.start, notes: [x] });
    }
    let states = [{ cost: 0, center: 0, ring: new Map(), path: [] }];
    for (const g of groups) {
      // the same pitch twice in a group (two parts in unison) is played once
      const seen = new Set();
      let ns = g.notes.filter((n) => (seen.has(n.midi) ? false : seen.add(n.midi)));
      ns.sort((a, b) => b.midi - a.midi);
      if (ns.length > tuning.length) ns = [...ns.slice(0, tuning.length - 1), ns[ns.length - 1]]; // keep the top and the bass
      const opts = ns.map((n) => {
        const o = [];
        tuning.forEach((open, i) => { const f = n.midi - open; if (f >= capo && f <= maxFret) o.push({ i, f: f === capo ? capo : f }); });
        return o;
      });
      const combos = [];
      const used = new Array(tuning.length).fill(false);
      const pick = [];
      (function dfs(k) {
        if (combos.length > 300) return;
        if (k === ns.length) { combos.push(pick.slice()); return; }
        for (const o of opts[k]) {
          if (used[o.i]) continue;
          used[o.i] = true; pick.push(o); dfs(k + 1); pick.pop(); used[o.i] = false;
        }
      })(0);
      if (!combos.length) continue; // can't be played in this tuning
      const next = [];
      for (const c of combos) {
        const fretted = c.filter((o) => o.f > capo).map((o) => o.f);
        const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
        const center = fretted.length ? fretted.reduce((a, b) => a + b, 0) / fretted.length : null;
        const opens = c.length - fretted.length;
        const own = (span > 3 ? (span - 3) * 12 : 0) + 0.15 * (center || 0);
        for (const st of states) {
          let cost = st.cost + own;
          // Open strings are welcome low on the neck. With the hand 4+ frets up they're awkward to find, so they
          // cost a bit more than a fretted note under the hand would: used up there only to save a real jump
          if (opens) {
            const hand = center != null ? center : st.center;
            cost += opens * (hand && hand - capo >= 4 ? 0.15 * hand + 1 : -0.4);
          }
          if (center != null && st.center) cost += Math.abs(center - st.center) * (Math.abs(center - st.center) > 4 ? 1.6 : 0.9);
          for (const o of c) { const r = st.ring.get(o.i); if (r && r > g.time + 0.05) cost += 2; } // that string is still ringing
          next.push({ cost, center: center == null ? st.center : center, c, from: st });
        }
      }
      next.sort((a, b) => a.cost - b.cost);
      states = next.slice(0, 10).map((x) => {
        const ring = new Map(x.from.ring);
        x.c.forEach((o, k) => ring.set(o.i, ns[k].start + ns[k].dur));
        return { cost: x.cost, center: x.center, ring, path: null, c: x.c, ns, from: x.from };
      });
    }
    // walk back along the best path
    for (let st = states[0]; st && st.c; st = st.from) {
      st.c.forEach((o, k) => { const n = st.ns[k]; n.str = strOf(o.i, tuning); n.fret = o.f; out.push(n); });
    }
    return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
  }

  // ---------------------------------------------------------------- chord names -> notes
  const SUFFIX = [
    [/^(maj7|ma7|M7|Δ7?|j7)$/, 'maj7'], [/^(maj9|M9|Δ9)$/, 'maj9'], [/^(m|min|mi|-)$/, 'm'], [/^(m7|min7|mi7|-7)$/, 'm7'],
    [/^(m6|min6|-6)$/, 'm6'], [/^(m9|min9|-9)$/, 'm9'], [/^(dim|°|o)$/, 'dim'], [/^(dim7|°7|o7)$/, 'dim7'],
    [/^(m7b5|m7-5|ø7?|min7b5)$/, 'm7b5'], [/^(aug|\+|\+5|#5)$/, 'aug'], [/^(sus4?)$/, 'sus4'], [/^(sus2|2)$/, 'sus2'],
    [/^(7sus4?|7sus)$/, '7sus4'], [/^(add9|add2)$/, 'add9'], [/^(madd9|m\(add9\)|madd2)$/, 'madd9'], [/^(mmaj7|mM7|m\(maj7\)|-maj7)$/, 'mMaj7'],
    [/^(|maj|M)$/, ''], [/^7$/, '7'], [/^6$/, '6'], [/^9$/, '9'],
  ];
  function parseChord(name) {
    const m = /^([A-G])([#b♯♭]?)([^/]*)(?:\/([A-G][#b♯♭]?))?$/.exec(String(name).trim());
    if (!m) return null;
    const acc = (a) => (a === '#' || a === '♯' ? 1 : a === 'b' || a === '♭' ? -1 : 0);
    const rootPc = (PC[m[1]] + acc(m[2]) + 12) % 12;
    let suf = m[3].replace(/[()]/g, (c) => (/m\(/.test(m[3]) ? c : ''));
    let sym = null, iv = null;
    if (/^5$/.test(suf)) { sym = '5'; iv = [0, 7]; }
    for (const [re, s] of SUFFIX) if (sym == null && re.test(suf)) sym = s;
    if (sym == null) {
      // something richer (11, 13, 7#9, 7b9, m11, add11...): its main chord, plus the 7th if it has one
      const minor = /^(m(?!aj)|min|-)/.test(suf);
      if (!/^(m|min|maj|M|dim|aug|sus|add|[0-9#b+-])/.test(suf)) return null;
      sym = minor ? (/7|9|11|13/.test(suf) ? 'm7' : 'm') : /maj/.test(suf) ? 'maj7' : /7|9|11|13/.test(suf) ? '7' : '';
    }
    if (!iv) { const tpl = (P.CHORD_TEMPLATES || []).find((t) => t[0] === sym); iv = tpl ? tpl[2] : [0, 4, 7]; }
    const bassPc = m[4] ? (PC[m[4][0]] + acc(m[4].slice(1)) + 12) % 12 : rootPc;
    return { name: String(name).trim(), rootPc, sym, iv, pcs: [...new Set(iv.map((x) => (rootPc + x) % 12))], bassPc };
  }

  // ---------------------------------------------------------------- chord shapes for any tuning
  // Searches the neck for the easiest way to play a chord: as many strings as fit, the right bass note,
  // a stretch of 4 frets, at most 4 fingers (a barre counts as one), low on the neck, open strings welcome.
  // Returns { frets: [per string, lowest first; -1 = don't play], fingers, base, barre } (frets are absolute; capo = open).
  // The shapes everyone learns first (standard tuning, lowest string first; x = not played)
  const OPEN_SHAPES = {
    C: 'x32010', C7: 'x32310', Cmaj7: 'x32000', Cadd9: 'x32030', 'C/G': '332010', 'C/E': '032010', 'C/B': 'x20010',
    D: 'xx0232', Dm: 'xx0231', D7: 'xx0212', Dmaj7: 'xx0222', Dm7: 'xx0211', Dsus4: 'xx0233', Dsus2: 'xx0230', 'D/F#': '200232', D5: 'xx023x',
    E: '022100', Em: '022000', E7: '020100', Em7: '022030', Emaj7: '021100', Esus4: '022200', E5: '022xxx',
    F: '133211', Fmaj7: 'xx3210', Fm: '133111',
    G: '320003', G7: '320001', Gmaj7: '320002', 'G/B': 'x20003', G5: '355xxx',
    A: 'x02220', Am: 'x02210', A7: 'x02020', Am7: 'x02010', Amaj7: 'x02120', Asus4: 'x02230', Asus2: 'x02200', A5: 'x022xx', 'Am/G': '302210', 'Am/C': 'x32210',
    B7: 'x21202', Bm: 'x24432', B: 'x24442', Bm7: 'x20202',
  };
  const openKey = (c) => c.rootPc + ':' + c.sym + ':' + c.bassPc;
  let openIndex = null;
  const shapeCache = new Map();
  function shapeFor(chord, tuning, capo = 0) {
    if (!chord) return null;
    const key = chord.name + '|' + tuning.join(',') + '|' + capo;
    if (shapeCache.has(key)) return shapeCache.get(key);
    // With a capo, chord names mean the shape you hold behind it (as chord sheets write them)
    if (capo) {
      const rel = shapeFor(chord, tuning, 0);
      const out = rel && { ...rel, frets: rel.frets.map((f) => (f < 0 ? f : f + capo)), base: rel.base + capo, barre: rel.barre && { ...rel.barre, fret: rel.barre.fret + capo } };
      shapeCache.set(key, out);
      return out;
    }
    if (sameTuning(tuning, TUNINGS[0].notes)) {
      if (!openIndex) {
        openIndex = new Map();
        for (const [nm, f] of Object.entries(OPEN_SHAPES)) { const c = parseChord(nm); if (c) openIndex.set(openKey(c), f); }
      }
      const f = openIndex.get(openKey(chord));
      if (f) {
        const frets = [...f].map((x) => (x === 'x' ? -1 : +x));
        const shape = finish(frets, frets.filter((x) => x > 0).length > 4 ? { fret: Math.min(...frets.filter((x) => x > 0)) } : null, 0);
        shapeCache.set(key, shape);
        return shape;
      }
    }
    const pcs = new Set(chord.pcs.concat(chord.bassPc));
    const fifth = (chord.rootPc + 7) % 12;
    const essential = chord.pcs.filter((p) => !(chord.pcs.length >= 4 && p === fifth));
    const power = chord.sym === '5';
    const N = tuning.length;
    let best = null;
    for (let pos = capo; pos <= capo + 11; pos++) {
      const lo = Math.max(pos, capo + 1), hi = pos + 3;
      const choices = tuning.map((open) => {
        const c = [-1];
        if (pcs.has((open + capo) % 12)) c.push(capo);
        for (let f = lo; f <= hi; f++) if (pcs.has((open + f) % 12)) c.push(f);
        return c;
      });
      const pick = new Array(N);
      (function dfs(i) {
        if (i === N) { judge(); return; }
        for (const f of choices[i]) { pick[i] = f; dfs(i + 1); }
      })(0);
      function judge() {
        const played = [];
        for (let i = 0; i < N; i++) if (pick[i] >= 0) played.push(i);
        if (played.length < (power ? 2 : Math.min(3, chord.pcs.length))) return;
        const bassI = played[0];
        if ((tuning[bassI] + pick[bassI]) % 12 !== chord.bassPc) return;
        const have = new Set(played.map((i) => (tuning[i] + pick[i]) % 12));
        if (!essential.every((p) => have.has(p))) return;
        const fretted = played.filter((i) => pick[i] > capo).map((i) => pick[i]);
        const fmin = fretted.length ? Math.min(...fretted) : 0;
        // fingers: a barre at the lowest fret covers every string from its first to its last use there
        let fingers = fretted.length, barre = null;
        if (fretted.length > 4) {
          const at = played.filter((i) => pick[i] === fmin);
          const from = at[0], to = at[at.length - 1];
          // the barre can't cover a string that has to sound open
          if (played.some((i) => i > from && i < to && pick[i] === capo)) return;
          barre = { fret: fmin, from, to };
          fingers = 1 + fretted.filter((f) => f > fmin).length;
        }
        if (fingers > 4) return;
        let inner = 0, upper = 0;
        for (let i = bassI; i < N; i++) if (pick[i] < 0) { if (played.some((j) => j > i)) inner++; else upper++; }
        const opens = played.filter((i) => pick[i] === capo).length;
        const fmax = fretted.length ? Math.max(...fretted) : 0;
        const span = fretted.length ? fmax - fmin : 0;
        let score = -6 * played.length + 3 * Math.max(0, fmin - capo - 1) + 2 * span + 9 * inner + (power ? 0 : 5) * upper + (barre ? 3 : 0)
          + (fmax - capo > 4 ? 4 * opens : -1 * opens); // open strings mixed with high frets are awkward
        if (power && played.length > 3) score += 25 * (played.length - 3);
        if (!best || score < best.score) best = { score, frets: pick.slice(), barre };
      }
    }
    const shape = best ? finish(best.frets, best.barre, capo) : null;
    shapeCache.set(key, shape);
    return shape;
  }
  // Which finger goes where: a barre takes the first finger, the rest follow fret by fret
  function finish(fr, barre, capo) {
    {
      const best = { barre };
      const fingers = fr.map(() => 0);
      const fretted = fr.map((f, i) => ({ f, i })).filter((x) => x.f > capo).sort((a, b) => a.f - b.f || a.i - b.i);
      let finger = 1;
      if (best.barre) {
        for (const x of fretted) if (x.f === best.barre.fret) fingers[x.i] = 1;
        finger = 2;
        for (const x of fretted) if (x.f > best.barre.fret) fingers[x.i] = Math.min(4, finger++);
      } else {
        const fmin = fretted.length ? fretted[0].f : 0;
        for (const x of fretted) fingers[x.i] = Math.min(4, Math.max(finger++, x.f - fmin + 1));
      }
      const playedFrets = fr.filter((f) => f > capo);
      return { frets: fr, fingers, barre: best.barre, base: playedFrets.length ? Math.min(...playedFrets) : capo + 1 };
    }
  }
  const shapeMidis = (shape, tuning) => shape.frets.map((f, i) => (f >= 0 ? tuning[i] + f : null));

  // ---------------------------------------------------------------- strum patterns
  // Per bar: [beat position, 'D' (down) | 'U' (up)]
  const PATTERNS = {
    4: [
      { id: 'folk', name: 'Down, down-up, up-down-up', hits: [[0, 'D'], [1, 'D'], [1.5, 'U'], [2.5, 'U'], [3, 'D'], [3.5, 'U']] },
      { id: 'quarters', name: 'Four downs', hits: [[0, 'D'], [1, 'D'], [2, 'D'], [3, 'D']] },
      { id: 'eighths', name: 'Down-up all the way', hits: [[0, 'D'], [0.5, 'U'], [1, 'D'], [1.5, 'U'], [2, 'D'], [2.5, 'U'], [3, 'D'], [3.5, 'U']] },
      { id: 'whole', name: 'One strum per bar', hits: [[0, 'D']] },
      { id: 'rock', name: 'Down, down, down-up, down-up', hits: [[0, 'D'], [1, 'D'], [2, 'D'], [2.5, 'U'], [3, 'D'], [3.5, 'U']] },
    ],
    3: [
      { id: 'waltz', name: 'Down, down-up, down-up', hits: [[0, 'D'], [1, 'D'], [1.5, 'U'], [2, 'D'], [2.5, 'U']] },
      { id: 'w3', name: 'Three downs', hits: [[0, 'D'], [1, 'D'], [2, 'D']] },
      { id: 'w1', name: 'One strum per bar', hits: [[0, 'D']] },
    ],
  };
  const patternsFor = (beats) => PATTERNS[beats] || PATTERNS[beats % 3 === 0 ? 3 : 4];

  // ---------------------------------------------------------------- chord sheets
  const CHORD_TOKEN = /^\(?([A-G][#b♯♭]?[^\s/()|]*(?:\/[A-G][#b♯♭]?)?)\)?$/;
  const isChord = (tok) => { const m = CHORD_TOKEN.exec(tok); return !!(m && parseChord(m[1])); };
  const isFiller = (tok) => /^(\||\|\||\/|\.|-+|x\d+|\d+x|\(x?\d+\)|N\.?C\.?|%|:?\|:?)$/i.test(tok);
  function chordLine(line) {
    const toks = line.trim().split(/\s+/).filter(Boolean);
    if (!toks.length) return null;
    const chords = toks.filter(isChord);
    if (!chords.length || chords.length + toks.filter(isFiller).length < toks.length) return null;
    const out = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(line))) if (isChord(m[0])) out.push({ col: m.index, name: CHORD_TOKEN.exec(m[0])[1] });
    return out;
  }

  // Reads a chord sheet: chords written over the lyrics (the usual tab-site layout) or ChordPro ([Am]words).
  // Each chord lasts one bar unless the sheet says otherwise. Returns a song with chordOnly set.
  function parseChordSheet(text, fileName) {
    const lines = text.replace(/\r/g, '').split('\n');
    const meta = { title: '', artist: '', bpm: 0, beats: 4, capo: 0, tuning: null, key: '' };
    const items = []; // { chord, words: [text...] , section }
    let section = '';
    const words = (s) => s.split(/\s+/).filter(Boolean);
    const addLine = (chords, lyric) => {
      if (!chords.length) {
        // words with no chord over them: sung over the chord before
        if (lyric.trim() && items.length) items[items.length - 1].words.push(...words(lyric));
        return;
      }
      chords.forEach((c, k) => {
        const from = k === 0 ? 0 : c.col, to = k + 1 < chords.length ? chords[k + 1].col : Infinity;
        const seg = lyric.slice(from, to);
        // a chord placed in the middle of a word: that word belongs to the chord where it starts
        items.push({ chord: c.name, words: words(seg), section, lineStart: k === 0, joinFirst: from > 0 && /\S/.test(lyric[from - 1] || '') && /^\S/.test(seg) });
        section = '';
      });
    };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.replace(/\t/g, '    ');
      const t = line.trim();
      if (!t) continue;
      const dir = /^\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}$/i.exec(t);
      if (dir) {
        const k = dir[1].toLowerCase(), v = (dir[2] || '').trim();
        if (k === 'title' || k === 't') meta.title = v;
        else if (k === 'artist' || k === 'subtitle' || k === 'st') meta.artist = meta.artist || v;
        else if (k === 'tempo') meta.bpm = parseFloat(v) || 0;
        else if (k === 'time') meta.beats = parseInt(v, 10) || 4;
        else if (k === 'capo') meta.capo = parseInt(v, 10) || 0;
        else if (k === 'key') meta.key = v;
        else if (/^(c|comment|ci|start_of_\w+|so\w)$/.test(k)) section = v || k.replace(/^start_of_|^so/, '');
        continue;
      }
      const capo = /^capo\s*[:\-]?\s*(\d+)/i.exec(t) || /^capo\s+on\s+(\d+)/i.exec(t);
      if (capo) { meta.capo = +capo[1]; continue; }
      const bpm = /^(?:tempo|bpm)\s*[:=]?\s*(\d+)/i.exec(t);
      if (bpm) { meta.bpm = +bpm[1]; continue; }
      const tun = /^tuning\s*[:\-]?\s*(.+)$/i.exec(t);
      if (tun) { meta.tuning = readTuning(tun[1]); continue; }
      const head = /^\[([^\]]+)\]$/.exec(t) || /^(intro|verse|pre-?chorus|chorus|bridge|outro|solo|interlude|instrumental|refrain|hook|coda|ending)\b[^a-z]*$/i.exec(t);
      if (head && !isChord(head[1].trim())) { section = head[1].trim(); continue; }
      if (/\[[A-G][^\]]*\]/.test(t)) {
        // ChordPro: [Am]lyrics [C]more
        const chords = [];
        let lyric = '';
        line.replace(/\[([^\]]+)\]|([^[]+)/g, (all, c, txt) => {
          if (c && parseChord(c)) chords.push({ col: lyric.length, name: c });
          else if (txt) lyric += txt;
          return '';
        });
        addLine(chords, lyric);
        continue;
      }
      const cl = chordLine(line);
      if (cl) {
        const nxt = lines[i + 1] != null ? lines[i + 1].replace(/\t/g, '    ') : '';
        if (nxt.trim() && !chordLine(nxt) && !/^\[[^\]]+\]$/.test(nxt.trim()) && !/^\{/.test(nxt.trim())) { addLine(cl, nxt); i++; }
        else addLine(cl, '');
        continue;
      }
      if (!meta.title && items.length === 0 && i < 4 && !/[|]/.test(t)) { meta.title = t.replace(/\s+(chords|tab|ver\.? ?\d*)$/i, ''); continue; }
      addLine([], line); // lyrics with no chords over them
    }
    if (!items.length) throw new Error("No chords found. A chord sheet has chord names (like Am, C, G7) above the words, or [Am] inside them.");
    const bpm = meta.bpm || 90, beats = meta.beats;
    const spb = 60 / bpm, barSec = beats * spb;
    const lead = barSec; // one empty bar before the first chord
    const chordList = [], lyrics = [], lyricLines = [];
    let t = lead;
    items.forEach((it) => {
      const chord = parseChord(it.chord);
      chordList.push({ time: t, dur: barSec, name: it.chord, chord, section: it.section });
      if (it.words.length) {
        if (it.lineStart || !lyricLines.length) lyricLines.push({ from: lyrics.length, to: lyrics.length - 1 });
        const step = barSec / it.words.length;
        it.words.forEach((w, k) => {
          if (k === 0 && it.joinFirst && lyrics.length) lyrics[lyrics.length - 1].joinNext = true;
          lyrics.push({ t: t + k * step, end: t + (k + 1) * step - 0.05, text: w, line: lyricLines.length - 1, joinNext: false });
        });
        lyricLines[lyricLines.length - 1].to = lyrics.length - 1;
      }
      t += barSec;
    });
    const bars = [];
    for (let b = 0; b <= t + 1e-6; b += barSec) bars.push(b);
    const base = (fileName || '').replace(/\.[^.]+$/, '');
    const song = {
      title: meta.title || base || 'Chord sheet',
      chordOnly: true, chordList, bars, notes: [],
      info: { bpm: Math.round(bpm), time: beats + '/4', key: meta.key || '', composer: meta.artist || '' },
      tempoMap: [{ t: 0, bpm }], beats, beatSec: spb,
      guitar: { tuning: meta.tuning, capo: meta.capo, tab: false },
    };
    if (lyrics.length) Object.assign(song, { lyrics, lyricLines });
    return song;
  }
  function readTuning(s) {
    const toks = s.trim().split(/[\s,-]+/).filter((x) => /^[A-G][#b♯♭]?$/.test(x));
    if (toks.length !== 6) return null;
    const pcs = toks.map((x) => (PC[x[0]] + (/[#♯]/.test(x) ? 1 : /[b♭]/.test(x) ? -1 : 0) + 12) % 12);
    // place each string just above the one below it, starting near the standard low E
    const out = [];
    let m = 40 + ((pcs[0] - 4 + 18) % 12) - 6;
    out.push(m);
    for (let i = 1; i < 6; i++) { let n = out[i - 1] + 1; while (n % 12 !== pcs[i]) n++; out.push(n); }
    return out;
  }

  // ---------------------------------------------------------------- songs for the guitar
  // A chord song's notes: each chord's shape, held for the length of the chord.
  function chordNotes(list, tuning, capo) {
    const notes = [];
    for (const c of list) {
      const shape = c.chord && shapeFor(c.chord, tuning, capo);
      c.shape = shape;
      if (!shape) continue;
      shape.frets.forEach((f, i) => {
        if (f < 0) return;
        notes.push({ midi: tuning[i] + f, start: c.time, dur: Math.max(0.1, c.dur - 0.04), hand: 'R', vel: 80, str: strOf(i, tuning), fret: f, chordRef: c });
      });
    }
    return notes;
  }

  // The guitar version of a song: every note with a string and fret for this tuning.
  // settings: { tuning, capo, frets }. view 'chords' turns a note song into its chords.
  function prepare(song, settings, view, detected) {
    const { tuning, capo, frets } = settings;
    const g = { ...song, guitarReady: true, tuningUsed: tuning.slice(), capoUsed: capo };
    g.muted = null; // (only where the file's own strings and frets are kept, below)
    if (song.chordOnly) {
      g.chordList = song.chordList.map((c) => ({ ...c }));
      g.notes = chordNotes(g.chordList, tuning, capo);
      return g;
    }
    if (view === 'chords') {
      // the song's harmony as a chord chart: each change of chord, held until the next
      const list = [];
      const src = (detected || []).filter((c) => c.side !== 'right');
      src.forEach((c, k) => {
        const end = k + 1 < src.length ? src[k + 1].time : c.time + 2;
        const name = c.chord.symbol.replace('♯', '#').replace('♭', 'b');
        const chord = parseChord(name);
        if (!chord) return;
        if (list.length && list[list.length - 1].name === name) { list[list.length - 1].dur = end - list[list.length - 1].time; return; }
        if (end - c.time < 0.35 && list.length) return; // passing harmony
        list.push({ time: c.time, dur: end - c.time, name, chord, numeral: c.numeral });
      });
      g.chordList = list;
      g.chordView = true;
      g.notes = chordNotes(list, tuning, capo);
      return g;
    }
    // keep the file's own strings and frets when it was written for this tuning (and no capo was added)
    const own = song.notes.filter((n) => n.str && n.fret != null); // (a transposed song's notes have lost their frets)
    if (own.length && sameTuning(song.guitar && song.guitar.tuning ? song.guitar.tuning : TUNINGS[0].notes, tuning) && capo === (song.guitar && song.guitar.capo || 0)) {
      // a notation staff and a tab staff of the same music: keep only the tab copy
      const tabbed = new Set(own.map((n) => Math.round(n.start * 100) + ':' + n.midi));
      g.notes = song.notes.filter((n) => n.str || !tabbed.has(Math.round(n.start * 100) + ':' + n.midi)).map((n) => ({ ...n, hand: 'R' }));
      if (song.muted) g.muted = song.muted; // the file's muted notes (x): shown where they're played
      const rest = g.notes.filter((n) => !n.str);
      if (rest.length) {
        const placed = fingerNotes(rest, tuning, capo, frets);
        g.notes = g.notes.filter((n) => n.str).concat(placed).sort((a, b) => a.start - b.start || a.midi - b.midi);
      }
    } else {
      g.notes = fingerNotes(song.notes, tuning, capo, frets).map((n) => ({ ...n, hand: 'R' }));
    }
    return g;
  }

  // ---------------------------------------------------------------- practice songs (traditional, free to use)
  function tabSong(title, bpm, beats, list, extra) {
    // list: [beat, beats long, string, fret], standard tuning
    const spb = 60 / bpm, lead = beats * spb;
    const std = TUNINGS[0].notes;
    const notes = list.map(([b, d, str, fret]) => ({ midi: std[6 - str] + fret, start: lead + b * spb, dur: d * spb * 0.95, hand: 'R', vel: 84, str, fret }));
    const end = Math.max(...list.map((x) => x[0] + x[1]));
    const bars = [];
    for (let b = 0; b <= end + beats; b += beats) bars.push(lead + b * spb - (extra && extra.pickup ? extra.pickup * spb : 0));
    return { title, notes, bars, info: { bpm, time: beats + '/4', ...(extra && extra.info) }, tempoMap: [{ t: 0, bpm }], guitar: { tuning: std.slice(), tab: true } };
  }
  const DEMOS = {
    warmup: { title: 'Chord warm-up: G, C, D, Em', load: () => parseChordSheet([
      '{title: Chord warm-up}', '{tempo: 70}', 'G    C    D    Em', 'G    C    D    G', 'Em   C    G    D', 'G    C    D    G',
    ].join('\n'), 'warm-up') },
    grace: { title: 'Amazing Grace (traditional, chords and words)', load: () => parseChordSheet([
      '{title: Amazing Grace}', '{artist: John Newton (1779), traditional tune}', '{time: 3/4}', '{tempo: 76}',
      'G           G7        C        G', 'Amazing grace, how sweet the sound',
      'G                     D', 'That saved a wretch like me',
      'G          G7         C       G', 'I once was lost, but now am found',
      'Em        D        G', 'Was blind, but now I see',
    ].join('\n'), 'amazing-grace') },
    penta: { title: 'E minor pentatonic, up and down', load: () => {
      const up = [[6, 0], [6, 3], [5, 0], [5, 2], [4, 0], [4, 2], [3, 0], [3, 2], [2, 0], [2, 3], [1, 0], [1, 3]];
      const path = up.concat(up.slice(0, -1).reverse());
      return tabSong('E minor pentatonic', 90, 4, path.map(([str, fret], k) => [k * 0.5, 0.5, str, fret]));
    } },
    green: { title: 'Greensleeves (traditional melody)', load: () => tabSong('Greensleeves', 96, 3, [
      [0, 1, 3, 2], [1, 2, 2, 1], [3, 1, 2, 3], [4, 1.5, 1, 0], [5.5, 0.5, 1, 1], [6, 1, 1, 0], [7, 2, 2, 3], [9, 1, 3, 4], [10, 1.5, 3, 0], [11.5, 0.5, 3, 2],
      [12, 1, 2, 0], [13, 2, 2, 1], [15, 1, 3, 2], [16, 1.5, 3, 2], [17.5, 0.5, 3, 1], [18, 1, 3, 2], [19, 2, 2, 0], [21, 1, 3, 1], [22, 2, 4, 2],
    ], { pickup: 1, info: { key: 'A minor' } }) },
  };

  P.Guitar = {
    demos: DEMOS,
    TUNINGS, tuningName, tuningLetters, sameTuning, idxOf, strOf, pcName, nice,
    fingerNotes, parseChord, shapeFor, shapeMidis, PATTERNS, patternsFor, parseChordSheet, readTuning, prepare,
    // Is this text a chord sheet? (it has lines made only of chord names, or [chords] inside words)
    looksLikeChordSheet(text) {
      if (/<score-partwise|<\?xml|<!DOCTYPE/i.test(text.slice(0, 500))) return false;
      const lines = text.split(/\r?\n/);
      let n = 0;
      for (const l of lines) if (chordLine(l) || /\[[A-G][#b♯♭]?[^\]]{0,8}\][a-z]/i.test(l)) n++;
      return n >= 2;
    },
  };
})();
