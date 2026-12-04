// Guitar Pro files (.gp3, .gp4, .gp5, .gpx, .gp) read with alphaTab (lib/alphaTab.min.js, MPL-2.0), turned into
// Karambit songs: every note keeps the string and fret the tab gives it, the file's tuning and capo, its tempo
// changes and repeats, and the words if the file has them.
(function (root) {
  const P = (root.PIANO = root.PIANO || {});
  const AT = () => root.alphaTab;

  const isGuitarPro = (name, u8) => {
    if (/\.(gp[345x]?|gtp)$/i.test(name || '')) return true;
    if (!u8 || u8.length < 20) return false;
    // GP3-5 start with "FICHIER GUITAR PRO" after a length byte; GP6 (.gpx) with "BCFZ"/"BCFS"
    const head = String.fromCharCode(...u8.slice(0, 20));
    return /FICHIER GUITAR PRO/.test(head) || /^BCF[ZS]/.test(head);
  };

  function load(bytes) {
    const at = AT();
    if (!at) throw new Error("Guitar Pro reading isn't available (alphaTab is missing).");
    const settings = new at.Settings();
    try {
      return { at, settings, score: at.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), settings) };
    } catch (err) {
      throw new Error("This Guitar Pro file couldn't be read" + (err && err.message ? ' (' + err.message + ')' : '') + '.');
    }
  }

  // The parts in the file a guitar can play: stringed tracks with notes (no drums)
  function partsOf(score) {
    const out = [];
    for (const tr of score.tracks) {
      const st = tr.staves[0];
      if (!st || tr.isPercussion || st.isPercussion || !st.isStringed || st.tuning.length < 4) continue;
      let notes = 0;
      for (const bar of st.bars) for (const v of bar.voices) for (const b of v.beats) notes += b.notes.length;
      if (!notes) continue;
      const low = Math.min(...st.tuning);
      const name = (tr.name || '').trim() || 'Track ' + (tr.index + 1);
      out.push({ index: tr.index, name, strings: st.tuning.length, notes, bass: low < 36 || /bass/i.test(name) });
    }
    return out;
  }
  // The part to open when nobody has chosen: the first guitar (not bass) part, else the first part
  const defaultPart = (parts) => (parts.find((p) => !p.bass && p.strings === 6) || parts.find((p) => !p.bass) || parts[0] || null);

  // The order the bars are played in (repeats, endings, D.C./D.S. jumps), each with its start tick and tempo changes
  function playOrder(at, settings, score) {
    const gen = new at.midi.MidiFileGenerator(score, settings, new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile()));
    gen.generate();
    return gen.tickLookup.masterBars;
  }

  function songOf(score, at, settings, trackIndex, bytes) {
    const parts = partsOf(score);
    if (!parts.length) throw new Error('This Guitar Pro file has no guitar part to play (only drums, or no notes).');
    const part = parts.find((p) => p.index === trackIndex) || defaultPart(parts);
    const track = score.tracks[part.index];
    const staff = track.staves[0];
    const nS = staff.tuning.length;
    const tuning = staff.tuning.slice().reverse(); // alphaTab lists the highest string first; Karambit the lowest
    const capo = staff.capo || 0;
    const order = playOrder(at, settings, score);
    if (!order.length) throw new Error('This Guitar Pro file has no bars.');

    // ticks (960 to a quarter note) -> seconds, through every tempo change
    const QT = 960;
    const changes = [{ tick: 0, bpm: score.tempo || 120 }];
    for (const mb of order) for (const c of mb.tempoChanges || []) if (c.tempo > 0) changes.push({ tick: c.tick, bpm: c.tempo });
    changes.sort((a, b) => a.tick - b.tick);
    const segs = [];
    let sec = 0;
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i];
      if (segs.length && segs[segs.length - 1].tick === c.tick) { segs[segs.length - 1].bpm = c.bpm; continue; }
      if (segs.length && segs[segs.length - 1].bpm === c.bpm) continue; // (every bar repeats its tempo)
      if (segs.length) { const p = segs[segs.length - 1]; sec += ((c.tick - p.tick) / QT) * (60 / p.bpm); }
      segs.push({ tick: c.tick, bpm: c.bpm, sec });
    }
    const toSec = (tick) => {
      let s = segs[0];
      for (const x of segs) { if (x.tick <= tick) s = x; else break; }
      return s.sec + ((tick - s.tick) / QT) * (60 / s.bpm);
    };

    const notes = [], bars = [], syls = [], measures = [];
    const lastOf = new Map(); // alphaTab note id -> the Karambit note it last made (to stretch ties)
    const lyricStaff = (() => {
      // the words: from this part if it has them, else from whichever part does (often the vocal track)
      const has = (st) => st && st.bars.some((b) => b.voices.some((v) => v.beats.some((bt) => bt.lyrics && bt.lyrics.some((l) => l && l.trim()))));
      if (has(staff)) return staff;
      for (const tr of score.tracks) if (has(tr.staves[0])) return tr.staves[0];
      return null;
    })();
    const seenLyricBar = new Set(); // the words are sung once, even where the bar repeats
    for (const mb of order) {
      const idx = mb.masterBar.index;
      bars.push(toSec(mb.start));
      measures.push({ index: idx, start: toSec(mb.start), end: toSec(mb.end), lenQ: (mb.end - mb.start) / QT }); // the written bar played when
      const bar = staff.bars[idx];
      if (bar) for (const voice of bar.voices) for (const beat of voice.beats) {
        if (beat.isRest || !beat.notes.length) continue;
        const t0 = mb.start + beat.playbackStart;
        const start = toSec(t0), end = toSec(t0 + beat.playbackDuration);
        for (const n of beat.notes) {
          if (n.isDead) continue; // a muted "x" has no pitch to listen for
          if (n.isTieDestination && n.tieOrigin && lastOf.has(n.tieOrigin.id)) {
            const k = lastOf.get(n.tieOrigin.id);
            k.dur = Math.max(k.dur, end - k.start - 0.01);
            lastOf.set(n.id, k);
            continue;
          }
          const str = nS - n.string + 1; // alphaTab: string 1 is the lowest; Karambit (like tab): 1 is the highest
          const fret = n.fret + capo; // frets are kept from the nut, so the capo itself is fret `capo`
          const midi = tuning[nS - str] + fret;
          if (!(midi >= 0 && midi < 128)) continue;
          const k = { midi, start, dur: Math.max(0.05, (end - start) * 0.95), hand: 'R', vel: n.isGhost ? 50 : 84, str, fret };
          notes.push(k);
          lastOf.set(n.id, k);
        }
      }
      if (lyricStaff && !seenLyricBar.has(idx)) {
        seenLyricBar.add(idx);
        const lb = lyricStaff.bars[idx];
        if (lb) for (const beat of lb.voices[0] ? lb.voices[0].beats : []) {
          const text = beat.lyrics && beat.lyrics[0] && beat.lyrics[0].trim();
          if (!text) continue;
          const t0 = mb.start + beat.playbackStart;
          for (const [w, piece] of text.split(/\s+/).entries()) {
            const joinNext = /-$/.test(piece);
            const clean = piece.replace(/-+$/, '');
            if (clean) syls.push({ t: toSec(t0) + w * 0.01, end: toSec(t0 + beat.playbackDuration), text: clean, joinNext });
          }
        }
      }
    }
    const last = order[order.length - 1];
    bars.push(toSec(last.end));
    notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (!notes.length) throw new Error(`The part "${part.name}" has no notes to play.`);

    const first = score.masterBars[0];
    const num = first ? first.timeSignatureNumerator : 4, den = first ? first.timeSignatureDenominator : 4;
    const title = (score.title || '').trim();
    const info = {
      bpm: segs[0].bpm,
      time: num + '/' + den,
      composer: [score.artist, score.music].map((x) => (x || '').trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', '),
      part: part.name,
    };
    if (score.album && score.album.trim()) info.album = score.album.trim();
    const song = {
      title: title || part.name,
      notes,
      bars,
      info,
      beats: num,
      tempoMap: segs.map((s) => ({ t: s.sec, bpm: s.bpm })),
      guitar: { tuning, capo, tab: true },
      gp: { part: part.index, parts },
      measures,
      source: { kind: 'gp', bytes: new Uint8Array(bytes) }, // for drawing the whole tab (score view)
    };
    if (syls.length && P.lyricsOut) Object.assign(song, P.lyricsOut(syls));
    return song;
  }

  P.GuitarPro = {
    isGuitarPro,
    // Every guitar part in the file: [{ index, name, strings, notes, bass }]
    parts(bytes) { return partsOf(load(bytes).score); },
    // The song for one part (trackIndex from parts(); left out: the main guitar part)
    read(bytes, trackIndex) {
      const { at, settings, score } = load(bytes);
      return songOf(score, at, settings, trackIndex, bytes);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
