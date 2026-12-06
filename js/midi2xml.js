// Sheet music for MIDI files: writes the notes out as a MusicXML score (two staves, rests, ties,
// triplets, key and time signatures), so MIDI songs scroll a score just like MusicXML imports.
// MIDI exported from notation software converts cleanly because every note sits exactly on the
// beat; MIDI recorded from someone playing is snapped to the nearest sensible note values.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const D = 24; // score divisions per quarter note: fits 32nd notes (3) and triplets (8, 4)

  // Note values in D units -> [type, dots]
  const PLAIN = {
    144: ['whole', 1], 96: ['whole', 0], 72: ['half', 1], 48: ['half', 0], 36: ['quarter', 1], 24: ['quarter', 0],
    18: ['eighth', 1], 12: ['eighth', 0], 9: ['16th', 1], 6: ['16th', 0], 3: ['32nd', 0],
  };
  const TRIPLET = { 32: 'half', 16: 'quarter', 8: 'eighth', 4: '16th' }; // three in the time of two
  const BIG = [144, 96, 72, 48, 36, 24, 18, 12, 9, 6, 3];
  const SMALL_PLAIN = [36, 24, 18, 12, 9, 6, 3];
  const SMALL_TRIP = [32, 16, 8, 4];

  // ---- measures and beats
  function beatOf(num, den) {
    if (den === 8 && num % 3 === 0) return 36; // 6/8, 9/8, 12/8, 3/8: dotted-quarter beats
    return Math.max(3, Math.round((4 * D) / den));
  }
  // The grids a stretch of `span` units can use, coarsest first
  function gridsFor(span, compound) {
    const duple = [24, 12, 6, 3].filter((g) => g <= span / 2 && span % g === 0);
    const trip = compound ? [] : [16, 8, 4].filter((g) => span % g === 0 && (span / g) % 3 === 0);
    return [...duple, ...trip].sort((a, b) => b - a);
  }
  const isTrip = (g) => g === 16 || g === 8 || g === 4;

  function buildMeasures(timeSigs, endU) {
    const sigs = timeSigs.slice().sort((a, b) => a.u - b.u);
    const out = [];
    let u = 0, i = 0, sig = { num: 4, den: 4 };
    while ((u < endU - 1e-6 || !out.length) && out.length < 5000) {
      while (i < sigs.length && sigs[i].u <= u + 1e-6) sig = sigs[i++];
      const len = Math.max(3, Math.round((sig.num * 4 * D) / sig.den));
      const beat = beatOf(sig.num, sig.den);
      const beats = Math.ceil(len / beat);
      // slots[staff][beat]: the rhythm grid of that beat, or of each half of it ({start, end, g} list)
      out.push({ start: u, len, num: sig.num, den: sig.den, beat, beats, slots: { 1: [], 2: [] } });
      u += len;
    }
    return out;
  }

  function measureAt(ms, u) {
    let lo = 0, hi = ms.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ms[mid].start <= u + 1e-6) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  // ---- key and spelling
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const NATURAL = [0, 2, 4, 5, 7, 9, 11];
  // chromatic step above the major tonic -> [scale-degree offset]; black notes as #1, b3, #4, #5, b7
  const DEGREE = [0, 0, 1, 2, 2, 3, 3, 4, 4, 5, 6, 6];
  function fifthsOfMajor(pc) {
    let f = (pc * 7) % 12;
    if (f > 6) f -= 12;
    return f;
  }
  function majorTonic(fifths) {
    return ((fifths * 7) % 12 + 12) % 12;
  }
  function tonicLetter(fifths) {
    // C G D A E B F# C# / F Bb Eb Ab Db Gb Cb
    return ((fifths * 4) % 7 + 7) % 7;
  }
  function spell(midi, fifths) {
    const t = majorTonic(fifths);
    const pc = midi % 12;
    const li = (tonicLetter(fifths) + DEGREE[(pc - t + 12) % 12]) % 7;
    let alter = pc - NATURAL[li];
    if (alter > 6) alter -= 12;
    if (alter < -6) alter += 12;
    return { step: LETTERS[li], alter, octave: Math.floor((midi - alter) / 12) - 1 };
  }
  // Krumhansl–Schmuckler key finding, for files without a key signature
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function guessKey(notes) {
    const h = new Array(12).fill(0);
    for (const n of notes) h[n.midi % 12] += n.off - n.on;
    let best = { score: -Infinity, fifths: 0, minor: false };
    for (let t = 0; t < 12; t++) {
      for (const [prof, minor] of [[MAJ, false], [MIN, true]]) {
        let s = 0;
        for (let i = 0; i < 12; i++) s += prof[i] * h[(t + i) % 12];
        if (s > best.score) best = { score: s, fifths: fifthsOfMajor(minor ? (t + 3) % 12 : t), minor };
      }
    }
    return best;
  }

  // ---- snapping notes to the grid
  // Each beat of each staff gets the coarsest grid its notes fit (16ths, triplets, 32nds...).
  // A beat that mixes two (triplets then 32nds, say) gets one grid per half.
  function fits(g, base, on, off) {
    let err = 0, ok = true;
    for (const r0 of on) {
      const r = r0 - base;
      const d = Math.abs(r - Math.round(r / g) * g);
      err += d;
      if (d > 0.5) ok = false;
    }
    for (const { r: r0, dur } of off) {
      const r = r0 - base;
      const up = Math.ceil(r / g - 1e-9) * g - r;
      if (up > Math.max(0.5, 0.15 * dur)) { ok = false; err += Math.min(up, g - up); }
    }
    return { ok, err };
  }
  function chooseGrid(span, compound, base, on, off) {
    const cands = gridsFor(span, compound);
    let pick = cands[0], best = Infinity;
    for (const [ci, g] of cands.entries()) {
      const f = fits(g, base, on, off);
      if (f.ok) return { g, ok: true };
      const score = f.err + 0.4 * (on.length + 1) * ci;
      if (score < best) { best = score; pick = g; }
    }
    return { g: pick, ok: false };
  }

  function pickGrids(ms, notes, staff) {
    const perBeat = new Map(); // mi*1000+bi -> {on: [r], off: [{r, dur}]} with r relative to the beat
    const place = (u) => {
      const mi = measureAt(ms, u), m = ms[mi];
      const bi = Math.min(m.beats - 1, Math.floor((u - m.start) / m.beat + 1e-9));
      const key = mi * 1000 + bi;
      if (!perBeat.has(key)) perBeat.set(key, { on: [], off: [] });
      return { b: perBeat.get(key), r: u - m.start - bi * m.beat };
    };
    for (const n of notes) {
      const a = place(n.on);
      a.b.on.push(a.r);
      const z = place(n.off);
      z.b.off.push({ r: z.r, dur: n.off - n.on });
    }
    ms.forEach((m, mi) => {
      const compound = m.beat === 36;
      const slots = (m.slots[staff] = []);
      for (let bi = 0; bi < m.beats; bi++) {
        const bs = bi * m.beat, be = Math.min(bs + m.beat, m.len);
        const b = perBeat.get(mi * 1000 + bi) || { on: [], off: [] };
        const whole = chooseGrid(be - bs, compound, 0, b.on, b.off);
        const half = (be - bs) / 2;
        if (!whole.ok && !compound && Number.isInteger(half) && half >= 6) {
          const inA = (r) => r < half - 0.5;
          const a = chooseGrid(half, false, 0, b.on.filter(inA), b.off.filter((o) => o.r <= half + 1e-9));
          const z = chooseGrid(half, false, half, b.on.filter((r) => !inA(r)), b.off.filter((o) => o.r > half + 1e-9));
          if (a.ok && z.ok) {
            slots.push([{ start: bs, end: bs + half, g: a.g, id: bi * 2 }, { start: bs + half, end: be, g: z.g, id: bi * 2 + 1 }]);
            continue;
          }
        }
        slots.push([{ start: bs, end: be, g: whole.g, id: bi * 2 }]);
      }
      // quarter-note triplets: three notes across two quarter beats (beats 1-2 or 3-4)
      if (m.beat === 24) {
        for (let bi = 0; bi + 1 < m.beats; bi += 2) {
          const A = slots[bi], B = slots[bi + 1];
          if (A.length > 1 || B.length > 1 || !isTrip(A[0].g) && !isTrip(B[0].g)) continue;
          const a = perBeat.get(mi * 1000 + bi) || { on: [], off: [] };
          const b = perBeat.get(mi * 1000 + bi + 1) || { on: [], off: [] };
          const on = [...a.on, ...b.on.map((r) => r + 24)];
          const off = [...a.off, ...b.off.map((o) => ({ r: o.r + 24, dur: o.dur }))];
          const crosses = on.some((r) => Math.abs(r - 16) < 0.6 || Math.abs(r - 32) < 0.6);
          if (crosses && fits(16, 0, on, off).ok) {
            const pair = [{ start: bi * 24, end: bi * 24 + 48, g: 16, id: bi * 2 }];
            slots[bi] = slots[bi + 1] = pair;
          }
        }
      }
    });
  }

  // The grid slot at measure-relative position p
  function slotAt(m, staff, p) {
    const bi = Math.max(0, Math.min(m.beats - 1, Math.floor(p / m.beat + 1e-9)));
    const list = m.slots[staff][bi];
    return list.length > 1 && p >= list[1].start - 1e-9 ? list[1] : list[0];
  }

  function snap(ms, staff, u, isOff, dur) {
    const m = ms[measureAt(ms, u)];
    // an end that falls exactly on a slot boundary belongs to the slot before it
    let sl = slotAt(m, staff, u - m.start);
    if (isOff && Math.abs(u - m.start - sl.start) < 1e-9 && u - m.start > 1e-9) sl = slotAt(m, staff, u - m.start - 1e-6);
    const g = sl.g, r = u - m.start - sl.start;
    if (isOff) {
      const up = Math.ceil(r / g - 1e-9) * g;
      if (up - r <= Math.max(0.5, 0.15 * dur)) return m.start + sl.start + up;
    }
    return m.start + sl.start + Math.round(r / g) * g;
  }

  // ---- playback effects written back as notation
  // A rolled chord is played as notes starting one after another but ending together:
  // start them all with the first and mark the chord as arpeggiated. (Raw units, before snapping.)
  function findArpeggios(list) {
    list.sort((a, b) => a.on - b.on || a.midi - b.midi);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.arp) continue;
      const group = [a];
      for (let j = i + 1; j < list.length && list[j].on - a.on <= 10; j++) {
        const m = list[j], last = group[group.length - 1];
        if (m.arp || Math.abs(m.off - a.off) > 1 || m.on - last.on > 4.5) continue;
        if (m.on - last.on < 0.5 && group.length > 1) continue;
        group.push(m);
      }
      const spread = group[group.length - 1].on - a.on;
      const rising = group.every((n, k) => !k || n.midi > group[k - 1].midi);
      const falling = group.every((n, k) => !k || n.midi < group[k - 1].midi);
      if (group.length >= 3 && spread >= 1.5 && (rising || falling)) {
        // notes struck with the first one join the chord too
        for (const n of list) if (!n.arp && Math.abs(n.on - a.on) < 0.5 && Math.abs(n.off - a.off) <= 1) group.push(n);
        for (const n of group) { n.on = a.on; n.arp = true; }
      }
    }
  }

  // A tremolo is played as the same notes repeated very fast (32nds): write it as longer notes
  // (one per beat) with tremolo strokes. (Snapped units.)
  function findTremolos(list, ms) {
    const chords = new Map();
    for (const n of list) {
      const k = n.on + ':' + n.off;
      if (!chords.has(k)) chords.set(k, { on: n.on, off: n.off, notes: [] });
      chords.get(k).notes.push(n);
    }
    const cs = [...chords.values()].sort((a, b) => a.on - b.on);
    const sig = (c) => c.notes.map((n) => n.midi).sort((a, b) => a - b).join(',');
    const drop = new Set(), add = [];
    for (let i = 0; i < cs.length; ) {
      let j = i;
      if (cs[i].off - cs[i].on <= 3) {
        const key = sig(cs[i]);
        while (j + 1 < cs.length && cs[j + 1].off - cs[j + 1].on <= 3 && Math.abs(cs[j + 1].on - cs[j].off) < 1e-9 && sig(cs[j + 1]) === key) j++;
      }
      if (j - i + 1 >= 4) {
        const from = cs[i].on, to = cs[j].off;
        for (let k = i; k <= j; k++) cs[k].notes.forEach((n) => drop.add(n));
        // one note per beat
        let p = from;
        while (p < to - 1e-9) {
          const m = ms[measureAt(ms, p)];
          const bi = Math.floor((p - m.start) / m.beat + 1e-9);
          let q = Math.min(to, m.start + (bi + 1) * m.beat, m.start + m.len);
          if (q <= p + 1e-9) q = to; // past the last measure
          for (const n of cs[i].notes) add.push({ midi: n.midi, on: p, off: q, staff: n.staff, trem: 3 });
          p = q;
        }
        i = j + 1;
      } else i++;
    }
    if (!drop.size) return list;
    return list.filter((n) => !drop.has(n)).concat(add).sort((a, b) => a.on - b.on || a.midi - b.midi);
  }

  // ---- voices: up to two per staff, each a run of non-overlapping chords
  function buildVoices(notes) {
    const byKey = new Map();
    for (const n of notes) {
      const k = n.on + ':' + n.off;
      if (!byKey.has(k)) byKey.set(k, { on: n.on, off: n.off, notes: [], arp: false, trem: 0 });
      const c = byKey.get(k);
      if (!c.notes.includes(n.midi)) c.notes.push(n.midi);
      if (n.str) (c.tab || (c.tab = {}))[n.midi] = [n.str, n.fret];
      if (n.arp) c.arp = true;
      if (n.trem) c.trem = n.trem;
    }
    const chords = [...byKey.values()];
    chords.forEach((c) => c.notes.sort((a, b) => a - b));
    chords.sort((a, b) => a.on - b.on || Math.max(...b.notes) - Math.max(...a.notes));
    const voices = [[], []];
    const endOf = (v) => (voices[v].length ? voices[v][voices[v].length - 1].off : -Infinity);
    for (const c of chords) {
      // a melody sliding into its next note: the MIDI holds the old note a little into the new one (a sung or
      // legato line). Still one line, so the old note ends where the new one starts, instead of the new one
      // starting a second voice. (A note held on under the new one, or longer than a beat into it, is a voice.)
      for (const vv of voices) {
        const last = vv[vv.length - 1];
        if (last && last.off > c.on && last.on < c.on && last.off <= c.off && last.off - c.on <= D) { last.off = c.on; break; }
      }
      let v = endOf(0) <= c.on ? 0 : endOf(1) <= c.on ? 1 : -1;
      if (v < 0) {
        // both voices busy: cut short whichever frees up first, or join its chord if it starts here too
        v = endOf(0) <= endOf(1) ? 0 : 1;
        const last = voices[v][voices[v].length - 1];
        if (last.on < c.on) last.off = c.on;
        else {
          for (const x of c.notes) if (!last.notes.includes(x)) last.notes.push(x);
          if (c.tab) last.tab = Object.assign(last.tab || {}, c.tab);
          last.notes.sort((a, b) => a - b);
          continue;
        }
      }
      voices[v].push(c);
    }
    return voices;
  }

  // ---- lyrics: each syllable goes under the note that starts with it, or under a rest when that staff is silent
  // input: [{u, si (preferred staff list: 0 right hand, 1 left hand, or null), exact, text, joinNext, color, brk}]
  // Words on rests are listed per staff in restLyrics[si] (sorted), for voiceXml to split the rests at.
  function placeLyrics(input, staffVoices, staves, ms) {
    const starts = staffVoices.map((vs) => vs.map((v) => new Map(v.map((c) => [Math.round(c.on * 1000), c]))));
    const restTaken = staves.map(() => new Set());
    const all = staves.map((_, si) => si);
    const silentAt = (si, at) => !staffVoices[si].some((v) => v.some((c) => c.on <= at + 1e-9 && c.off > at + 1e-9));
    const onNote = (it, si) => {
      if (!staves[si].length) return false;
      const at = it.exact ? it.u : snap(ms, si + 1, it.u, false, 0);
      for (const v of [0, 1]) {
        const c = starts[si][v].get(Math.round(at * 1000));
        if (c && !c.lyric) { c.lyric = it; it.on = c.on; it.si = si; it.placed = true; return true; }
      }
      return false;
    };
    const onRest = (it, si) => {
      if (!staves[si].length) return false;
      const at = snap(ms, si + 1, it.u, false, 0); // a rest can only be split on its beat's grid
      const key = Math.round(at * 1000);
      if (at >= ms[ms.length - 1].start + ms[ms.length - 1].len - 1e-9 || restTaken[si].has(key) || !silentAt(si, at)) return false;
      restTaken[si].add(key);
      it.on = at; it.si = si; it.placed = true; it.rest = true;
      return true;
    };
    for (const it of input) {
      // (a word from the file: the melody first, when there is one, then the right hand)
      const order = it.si == null ? [...all.slice(2).filter((s) => staves[s].length), 0, 1] : [it.si, ...all.filter((s) => s !== it.si && s < 2)];
      // a word put on a rest in the editor stays on that staff; a word from the file goes on the nearest note
      const ok = it.exact
        ? order.some((si) => onNote(it, si) || onRest(it, si))
        : order.some((si) => onNote(it, si)) || order.some((si) => onRest(it, si));
      if (!ok) { it.on = it.u; if (it.si == null) it.si = staves[0].length ? 0 : 1; }
    }
    const restLyrics = all.map((si) => input.filter((it) => it.rest && it.si === si).sort((a, b) => a.on - b.on));
    // begin / middle / end of each word, per staff, in score order
    for (const si of all) {
      const list = input.filter((it) => it.placed && it.si === si).sort((a, b) => a.on - b.on);
      list.forEach((it, k) => {
        const prevJoins = k > 0 && list[k - 1].joinNext;
        it.syllabic = prevJoins ? (it.joinNext ? 'middle' : 'end') : it.joinNext ? 'begin' : 'single';
      });
    }
    return restLyrics;
  }

  // Does measure-relative position e fall on the rhythm grid of the slot it ends (so a value can stop there)?
  function onGrid(m, staff, e) {
    if (e >= m.len - 1e-9) return true;
    const sl = slotAt(m, staff, e - 1e-6);
    const r = e - sl.start;
    return Math.abs(r - Math.round(r / sl.g) * sl.g) < 1e-6;
  }

  // ---- splitting a stretch of a measure into note values
  // Returns [{len, trip, slot}] for the stretch [p, end) (measure-relative) of one staff.
  function pieces(m, staff, p, end) {
    const out = [];
    let guard = 0;
    while (p < end - 1e-9 && guard++ < 200) {
      const r = end - p;
      const bi = Math.min(m.beats - 1, Math.floor(p / m.beat + 1e-9));
      const bs = bi * m.beat;
      let v = 0, trip = false, id = -1;
      const here = slotAt(m, staff, p);
      const longTrip = isTrip(here.g) && here.end - here.start > m.beat; // quarter-note triplets
      if (Math.abs(p - bs) < 1e-9 && r >= m.beat && !longTrip) {
        for (const c of BIG) {
          if (c > r || c < m.beat) continue;
          // (it mustn't end partway through a triplet: what's left there couldn't be written)
          if (!onGrid(m, staff, p + c)) continue;
          if (c % m.beat === 0) { v = c; break; }
          // dotted value that ends halfway through the next beat (e.g. dotted quarter + eighth)
          const next = m.slots[staff][bi + 1];
          const ng = next && next[0].g;
          if (m.beat !== 36 && c === 1.5 * m.beat && ng && !isTrip(ng) && (m.beat / 2) % ng === 0) { v = c; break; }
        }
      }
      if (!v) {
        const sl = slotAt(m, staff, p);
        const g = sl.g;
        trip = isTrip(g);
        id = sl.id;
        const lim = Math.min(r, sl.end - p);
        for (const c of trip ? SMALL_TRIP : SMALL_PLAIN) if (c <= lim + 1e-9 && c % g === 0) { v = c; break; }
        if (!v) throw new Error('Could not write a note of length ' + lim);
      }
      out.push({ len: v, trip, slot: id });
      p += v;
    }
    return out;
  }

  // ---- XML
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function noteXml(o) {
    let s = o.hidden ? '<note print-object="no">' : '<note>';
    if (o.chord) s += '<chord/>';
    if (o.pitch) {
      s += `<pitch><step>${o.pitch.step}</step>${o.pitch.alter ? `<alter>${o.pitch.alter}</alter>` : ''}<octave>${o.pitch.octave}</octave></pitch>`;
    } else s += o.measureRest ? '<rest measure="yes"/>' : '<rest/>';
    s += `<duration>${o.len}</duration>`;
    if (o.tieStop) s += '<tie type="stop"/>';
    if (o.tieStart) s += '<tie type="start"/>';
    s += `<voice>${o.voice}</voice>`;
    if (!o.measureRest) {
      const [type, dots] = o.trip ? [TRIPLET[o.len], 0] : PLAIN[o.len];
      s += `<type>${type}</type>` + '<dot/>'.repeat(dots);
      if (o.trip) s += '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
    }
    if (o.stem && o.pitch) s += `<stem>${o.stem}</stem>`;
    s += `<staff>${o.staff}</staff>`;
    if (o.beams) s += o.beams.join('');
    let n = '';
    if (o.tieStop) n += '<tied type="stop"/>';
    if (o.tieStart) n += '<tied type="start"/>';
    if (o.tupStart) n += '<tuplet type="start" bracket="yes"/>';
    if (o.tech) n += `<technical><string>${o.tech[0]}</string><fret>${o.tech[1]}</fret></technical>`;
    if (o.arp) n += '<arpeggiate/>';
    if (o.trem) n += `<ornaments><tremolo type="single">${o.trem}</tremolo></ornaments>`;
    if (o.tupStop) n += '<tuplet type="stop"/>';
    if (n) s += `<notations>${n}</notations>`;
    if (o.lyric) s += `<lyric number="1"><syllabic>${o.lyric.syllabic}</syllabic><text>${esc(o.lyric.text)}</text></lyric>`;
    return s + '</note>';
  }

  // Writes one voice of one measure. chords: the voice's chords; ptr: {i} index into them.
  function voiceXml(m, chords, ptr, voice, staff, opts) {
    const me = m.start + m.len;
    while (ptr.i < chords.length && chords[ptr.i].off <= m.start + 1e-9) ptr.i++;
    const segs = [];
    let pos = m.start;
    for (let i = ptr.i; i < chords.length && chords[i].on < me - 1e-9; i++) {
      const c = chords[i];
      const a = Math.max(c.on, m.start), b = Math.min(c.off, me);
      if (a > pos + 1e-9) segs.push({ a: pos, b: a, chord: null });
      segs.push({ a, b, chord: c, tieIn: c.on < m.start - 1e-9, tieOut: c.off > me + 1e-9 });
      pos = b;
    }
    const words = (opts.restLyrics || []).filter((it) => it.on >= m.start - 1e-9 && it.on < me - 1e-9);
    if (!segs.some((s) => s.chord)) {
      if (opts.optional) return null;
      if (!words.length) return noteXml({ len: m.len, voice, staff, measureRest: true });
    }
    if (pos < me - 1e-9) segs.push({ a: pos, b: me, chord: null });
    // words sung over silence: split the rests where they start, and hang each word on its rest
    if (words.length) {
      const out = [];
      for (const sg of segs) {
        if (sg.chord) { out.push(sg); continue; }
        const cuts = words.filter((w) => w.on > sg.a + 1e-9 && w.on < sg.b - 1e-9).map((w) => w.on);
        const bounds = [sg.a, ...cuts, sg.b];
        for (let k = 0; k + 1 < bounds.length; k++) {
          const a = bounds[k];
          out.push({ a, b: bounds[k + 1], chord: null, lyric: words.find((w) => Math.abs(w.on - a) < 1e-9) || null });
        }
      }
      segs.length = 0;
      segs.push(...out);
    }

    const els = []; // one per written value: {len, trip, beat, chord, tieStop, tieStart}
    for (const sg of segs) {
      const ps = pieces(m, opts.grid || staff, sg.a - m.start, sg.b - m.start); // (grid: the staff the rhythm grids were made for)
      ps.forEach((pc, k) => {
        els.push({
          ...pc,
          chord: sg.chord,
          tieStop: sg.chord && (k > 0 || sg.tieIn),
          tieStart: sg.chord && (k < ps.length - 1 || sg.tieOut),
          first: sg.chord && k === 0 && !sg.tieIn,
          lyric: !sg.chord && k === 0 ? sg.lyric || null : null,
        });
      });
    }
    // triplet brackets: one per beat
    els.forEach((e, k) => {
      if (!e.trip) return;
      const prev = els[k - 1], next = els[k + 1];
      e.tupStart = !(prev && prev.trip && prev.slot === e.slot);
      e.tupStop = !(next && next.trip && next.slot === e.slot);
      if (e.tupStart && e.tupStop) e.tupStart = e.tupStop = false;
    });
    // beams: eighths and shorter within one beat (or half beat) are joined
    const levelOf = (e) => {
      if (!e || !e.chord) return 0;
      const type = e.trip ? TRIPLET[e.len] : PLAIN[e.len][0];
      return { eighth: 1, '16th': 2, '32nd': 3 }[type] || 0;
    };
    for (let k = 0; k < els.length; ) {
      if (!levelOf(els[k]) || els[k].slot < 0) { k++; continue; }
      let j = k;
      while (j + 1 < els.length && levelOf(els[j + 1]) && els[j + 1].slot === els[k].slot) j++;
      if (j > k) {
        const g = els.slice(k, j + 1);
        const top = Math.max(...g.map(levelOf));
        g.forEach((e) => (e.beams = []));
        for (let L = 1; L <= top; L++) {
          g.forEach((e, i) => {
            if (levelOf(e) < L) return;
            const before = i > 0 && levelOf(g[i - 1]) >= L, after = i < g.length - 1 && levelOf(g[i + 1]) >= L;
            const v = before && after ? 'continue' : after ? 'begin' : before ? 'end' : i === 0 ? 'forward hook' : 'backward hook';
            e.beams.push(`<beam number="${L}">${v}</beam>`);
          });
        }
      }
      k = j + 1;
    }
    let s = '';
    for (const e of els) {
      if (!e.chord) {
        s += noteXml({ len: e.len, trip: e.trip, voice, staff, hidden: opts.hiddenRests, tupStart: e.tupStart, tupStop: e.tupStop, lyric: e.lyric });
        continue;
      }
      e.chord.notes.forEach((midi, j) => {
        s += noteXml({
          pitch: spell(midi, opts.fifths), len: e.len, trip: e.trip, voice, staff, chord: j > 0,
          tieStart: e.tieStart, tieStop: e.tieStop, stem: opts.stem,
          tupStart: j === 0 && e.tupStart, tupStop: j === 0 && e.tupStop, beams: j === 0 ? e.beams : null,
          lyric: j === 0 && e.first ? e.chord.lyric : null,
          arp: e.chord.arp && !e.tieStop, trem: j === 0 && e.chord.trem && e.len >= 6 ? e.chord.trem : 0,
          tech: e.chord.tab && e.chord.tab[midi] ? [e.chord.tab[midi][0], e.chord.tab[midi][1] - (opts.capo || 0)] : null,
        });
      });
    }
    return s;
  }

  // in: { tpq, notes: [{midi, on, off, hand}] in ticks, timeSigs: [{tick, num, den}], keySigs: [{tick, fifths, minor}], toSec,
  //       lyrics: [{tick, text, joinNext}] from the file, or lyricItems: [{mi, q, g, text, joinNext, color}] (edited) }
  // out: { xml, measures, lyricItems, staffCount }: measures ties song time to the written measures (for the
  //      sheet strip); lyricItems are the lyrics by bar (mi), beat (q, quarter notes) and staff (g), with times
  //     tab: { tuning (lowest string first), capo, name }: a guitar tab instead, every note on the one staff with
  //     its string and fret (notes: str, 1 = the highest string, and fret, counted from the nut)
  //     endTick: where the music ends, when bars of rest follow the last note (else the bars stop at the last note)
  //     melodies: [{id, name}]: the other instruments, notes with those hands ('M', 'M2'...), each written as a
  //     part of its own above the piano (out: melodies, how many)
  P.midiToScore = function ({ tpq, notes, timeSigs, keySigs, toSec, lyrics, lyricItems, tab, endTick, melodies }) {
    const mels = tab ? [] : melodies || [];
    const melStaff = new Map(mels.map((m, k) => [m.id, 3 + k])); // (staves 1 and 2 are the piano's)
    if (!notes.length) return null;
    const toU = (tick) => (tick * D) / tpq;
    let ns = notes.map((n) => ({ midi: n.midi, on: toU(n.on), off: toU(n.off), staff: tab ? 1 : n.hand === 'L' ? 2 : melStaff.get(n.hand) || 1, str: n.str, fret: n.fret }));
    const endRaw = Math.max(...ns.map((n) => n.off), endTick ? toU(endTick) : 0);
    const ms = buildMeasures(timeSigs.map((t) => ({ u: toU(t.tick), num: t.num, den: t.den })), endRaw);

    const SN = [1, 2, ...mels.map((m, k) => 3 + k)];
    for (const s of SN) findArpeggios(ns.filter((n) => n.staff === s));
    for (const s of SN) pickGrids(ms, ns.filter((n) => n.staff === s), s);
    for (const n of ns) {
      const dur = n.off - n.on;
      n.on = snap(ms, n.staff, n.on, false, dur);
      n.off = snap(ms, n.staff, n.off, true, dur);
      if (n.off <= n.on + 1e-9) {
        const m = ms[measureAt(ms, n.on)];
        n.off = n.on + slotAt(m, n.staff, n.on - m.start).g;
      }
    }
    // Tidy each staff: drop repeats, stop a pitch before it sounds again, and close small gaps
    // left by MIDI playback shortening notes (so a quarter note isn't written as a dotted eighth + rest).
    const staves = SN.map((s) => ns.filter((n) => n.staff === s).sort((a, b) => a.on - b.on || a.midi - b.midi));
    for (let si = 0; si < staves.length; si++) {
      const list = staves[si];
      const lastOf = new Map();
      for (const n of list) {
        const prev = lastOf.get(n.midi);
        if (prev && prev.off > n.on + 1e-9) prev.off = n.on;
        lastOf.set(n.midi, n);
      }
      for (let i = list.length - 1; i >= 0; i--) if (list[i].off <= list[i].on + 1e-9) list.splice(i, 1);
      const onsets = [...new Set(list.map((n) => n.on))].sort((a, b) => a - b);
      let k = 0;
      for (const n of list) {
        while (k < onsets.length && onsets[k] <= n.on + 1e-9) k++;
        const next = onsets[k];
        if (next != null && n.off < next - 1e-9 && next - n.off <= 0.25 * (next - n.on)) n.off = next;
      }
      staves[si] = findTremolos(list, ms);
    }
    const used = staves.slice(0, 2).filter((l) => l.length);
    const twoStaves = used.length === 2;
    const nm = mels.length;
    const endU = Math.max(...ns.map((n) => n.off), endTick ? toU(endTick) : 0);
    while (ms[ms.length - 1].start + ms[ms.length - 1].len < endU - 1e-9) {
      const last = ms[ms.length - 1];
      ms.push({ ...last, start: last.start + last.len });
    }
    while (ms.length > 1 && ms[ms.length - 1].start >= endU - 1e-9) ms.pop();

    const staffVoices = staves.map((l) => buildVoices(l));
    // Lyrics: from the file (by tick), or the song's edited lyrics (by bar and beat)
    // (g: the place in song.staffMap, in the order drawn: the other instruments first, then the piano's staves)
    const outStaff = (si) => (si >= 2 ? si - 2 : nm + (twoStaves ? si : 0));
    const siOfStaff = (g) => (g < nm ? g + 2 : twoStaves ? (g - nm === 1 ? 1 : 0) : staves[0].length ? 0 : 1);
    // (a word saved with the staff it was under: that hand's or instrument's staff, if it has notes)
    const lyricStaff = (hand) => {
      const si = hand === 'R' ? 0 : hand === 'L' ? 1 : melStaff.has(hand) ? melStaff.get(hand) - 1 : null;
      return si != null && staves[si] && staves[si].length ? si : null;
    };
    const input = lyricItems
      // (q is stored rounded, so 1⅔ comes back as 1.6667: every note starts on a whole unit, so round to it)
      ? lyricItems.filter((it) => ms[it.mi]).map((it) => ({ u: Math.round(ms[it.mi].start + it.q * D), si: siOfStaff(it.g || 0), exact: true,
          text: it.text, joinNext: !!it.joinNext, color: it.color || null, brk: !!it.brk }))
      : (lyrics || []).filter((y) => y.tick != null).map((y) => ({ u: toU(y.tick), si: lyricStaff(y.hand), text: y.text, joinNext: !!y.joinNext, color: y.color || null, brk: !!y.brk }));
    const restLyrics = placeLyrics(input, staffVoices, staves, ms);
    const items = input.map((it) => {
      const mi = measureAt(ms, it.on);
      return { mi, q: Math.round(((it.on - ms[mi].start) / D) * 1e4) / 1e4, g: outStaff(it.si), verse: 1,
        text: it.text, joinNext: it.joinNext, color: it.color, brk: it.brk, t: toSec((it.on * tpq) / D) };
    }).sort((a, b) => a.t - b.t || a.g - b.g);
    const keys = keySigs.map((k) => ({ u: toU(k.tick), fifths: Math.max(-7, Math.min(7, k.fifths)), minor: k.minor })).sort((a, b) => a.u - b.u);
    const guessed = keys.length ? null : guessKey(ns);
    const keyAt = (u) => {
      if (guessed) return guessed;
      let k = keys[0];
      for (const x of keys) if (x.u <= u + 1e-6) k = x;
      return k;
    };
    const oneClef = used.length === 1 && used[0] === staves[1] ? 'F' : 'G';
    const avgOf = (l) => l.reduce((s, n) => s + n.midi, 0) / (l.length || 1);
    const clefOf = (si) => (avgOf(staves[si]) < 60 ? 'F' : 'G'); // (mostly below middle C: the bass clef)

    const ptrs = staffVoices.map(() => [{ i: 0 }, { i: 0 }]);
    // one part: the piano's staves (sis 0 and 1), or one other instrument (si 2 and up)
    const partBody = (sis, melody) => {
    let prevKey = null, prevTime = '';
    let body = '';
    ms.forEach((m, mi) => {
      body += `<measure number="${mi + 1}">`;
      const key = keyAt(m.start);
      const time = m.num + '/' + m.den;
      let attr = '';
      if (mi === 0) attr += `<divisions>${D}</divisions>`;
      if (!prevKey || prevKey.fifths !== key.fifths) attr += `<key><fifths>${key.fifths}</fifths><mode>${key.minor ? 'minor' : 'major'}</mode></key>`;
      if (time !== prevTime) attr += `<time><beats>${m.num}</beats><beat-type>${m.den}</beat-type></time>`;
      if (mi === 0 && tab) {
        const lines = tab.tuning.map((m, i) => {
          const p = spell(m, 0);
          return `<staff-tuning line="${i + 1}"><tuning-step>${p.step}</tuning-step>${p.alter ? `<tuning-alter>${p.alter}</tuning-alter>` : ''}<tuning-octave>${p.octave}</tuning-octave></staff-tuning>`;
        }).join('');
        // (guitar music is written an octave above where it sounds)
        attr += `<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose><clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-lines>${tab.tuning.length}</staff-lines>${lines}${tab.capo ? `<capo>${tab.capo}</capo>` : ''}</staff-details>`;
      } else if (mi === 0 && melody) {
        const c = clefOf(sis[0]);
        attr += `<clef><sign>${c}</sign><line>${c === 'G' ? 2 : 4}</line></clef>`;
      } else if (mi === 0) {
        attr += twoStaves
          ? '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>'
          : `<clef><sign>${oneClef}</sign><line>${oneClef === 'G' ? 2 : 4}</line></clef>`;
      }
      if (attr) body += `<attributes>${attr}</attributes>`;
      prevKey = key;
      prevTime = time;

      const parts = [];
      staffVoices.forEach((voices, si) => {
        if (!sis.includes(si) || !staves[si].length) return;
        const staff = melody ? 1 : twoStaves ? si + 1 : 1;
        const vBase = si === 1 ? 5 : 1;
        const capo = tab ? tab.capo || 0 : 0;
        const second = voiceXml(m, voices[1], ptrs[si][1], vBase + 1, staff, { fifths: key.fifths, optional: true, hiddenRests: true, stem: 'down', capo, grid: si + 1 });
        const first = voiceXml(m, voices[0], ptrs[si][0], vBase, staff, { fifths: key.fifths, stem: second ? 'up' : null, restLyrics: restLyrics[si], capo, grid: si + 1 });
        parts.push(first);
        if (second) parts.push(second);
      });
      body += parts.join(`<backup><duration>${m.len}</duration></backup>`);
      if (mi === ms.length - 1) body += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
      body += '</measure>';
    });
    return body;
    };

    const pianoPart = `<part id="P1">${partBody([0, 1], false)}</part>`;
    const melParts = mels.map((m, k) => `<part id="PM${k + 1}">${partBody([k + 2], true)}</part>`).join('');
    const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<score-partwise version="3.1"><part-list>' +
      mels.map((m, k) => `<score-part id="PM${k + 1}"><part-name>${esc(m.name || 'Melody')}</part-name></score-part>`).join('') +
      '<score-part id="P1"><part-name>' + esc(tab ? tab.name || 'Guitar' : 'Piano') + '</part-name></score-part></part-list>' +
      melParts + pianoPart + '</score-partwise>';
    const sec = (u) => toSec((u * tpq) / D);
    const measures = ms.map((m, i) => ({ index: i, start: sec(m.start), end: sec(m.start + m.len), lenQ: m.len / D }));
    return { xml, measures, lyricItems: items, staffCount: twoStaves ? 2 : 1, melodies: nm };
  };
})();
