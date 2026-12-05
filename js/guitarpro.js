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
      const score = at.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), settings);
      for (const tr of score.tracks) try { placeLyrics(tr); } catch (e) { console.warn('Lyrics left as they are:', e); }
      return { at, settings, score };
    } catch (err) {
      throw new Error("This Guitar Pro file couldn't be read" + (err && err.message ? ' (' + err.message + ')' : '') + '.');
    }
  }

  // The words go one syllable to each sung note, as Guitar Pro places them: never on a grace note, nor on a
  // note that is only tied on from the one before (it's still the same syllable). Some files put syllables
  // there too, and every word after it comes one note too early, more with each one: a few verses in, the
  // second verse can be sung over the first chorus. A word found on such a note moves on to the next sung
  // note, and the ones after it with it, until a sung note the file left without a word takes up the slack.
  // That's done only if no word is left over at the end: first skipping grace notes and tied notes, else
  // grace notes alone (a file whose words only fit on its tied notes means them there). Else, as written.
  function placeLyrics(track) {
    const st = track.staves[0];
    if (!st) return;
    const beats = [];
    for (const bar of st.bars) if (bar.voices[0]) for (const b of bar.voices[0].beats) beats.push(b);
    const silent = (b) => b.isEmpty || b.isRest || !b.notes.length;
    const rules = [
      (b) => silent(b) || !!b.graceType || b.notes.every((n) => n.isTieDestination),
      (b) => silent(b) || !!b.graceType,
    ];
    const lines = Math.max(0, ...beats.map((b) => (b.lyrics ? b.lyrics.length : 0)));
    for (let li = 0; li < lines; li++) {
      const word = (b) => (b.lyrics && b.lyrics[li]) || '';
      for (const skip of rules) {
        if (!beats.some((b) => word(b) && skip(b))) break; // already one to a sung note
        const placed = new Map(), wait = [];
        for (const b of beats) {
          if (word(b)) wait.push(word(b));
          if (!skip(b) && wait.length) placed.set(b, wait.shift());
        }
        if (wait.length) continue; // words left over: try the next rule
        for (const b of beats) {
          const w = placed.get(b) || '';
          if (!b.lyrics) { if (!w) continue; b.lyrics = new Array(lines).fill(''); }
          b.lyrics[li] = w;
        }
        break;
      }
    }
  }

  // The parts in the file that can be played: every track with notes but the drums. Stringed ones (guitars,
  // basses) keep their strings and frets; the others (keys, vocals, strings...) can be played on the piano.
  // (Guitar Pro gives every track strings, a piano's too: a part is a guitar's or bass's when it's a guitar or bass
  // sound (General MIDI 24-39), a banjo/sitar/koto-like one (104-107), or it's written as tab)
  const isStringed = (st, tr) => {
    if (!st || !st.isStringed || st.tuning.length < 4) return false;
    const prog = tr && tr.playbackInfo ? tr.playbackInfo.program : -1;
    return (prog >= 24 && prog <= 39) || (prog >= 104 && prog <= 107) || !!st.showTablature;
  };
  function partsOf(score) {
    const out = [];
    for (const tr of score.tracks) {
      const st = tr.staves[0];
      if (!st || tr.isPercussion || st.isPercussion) continue;
      let notes = 0;
      for (const sf of tr.staves) for (const bar of sf.bars) for (const v of bar.voices) for (const b of v.beats) notes += b.notes.length;
      if (!notes) continue;
      const stringed = isStringed(st, tr);
      const name = (tr.name || '').trim() || 'Track ' + (tr.index + 1);
      out.push({ index: tr.index, name, stringed, strings: stringed ? st.tuning.length : 0, notes, bass: stringed && (Math.min(...st.tuning) < 36 || /bass/i.test(name)) });
    }
    return out;
  }
  // The part to open when nobody has chosen: the first guitar (not bass) part, else any guitar, else the first part
  const defaultPart = (parts) => (parts.find((p) => p.stringed && !p.bass && p.strings === 6) || parts.find((p) => p.stringed && !p.bass) || parts.find((p) => p.stringed) || parts[0] || null);

  // How the note is played, for showing on the falling notes: bends, slides, hammer-ons and pull-offs,
  // vibrato and harmonics (shown only; the app listens for the note itself)
  const steps = (q) => { // a bend in quarter tones -> "¼", "½", "full", "1½"...
    if (q === 4) return 'full';
    const whole = Math.floor(q / 4), rest = q % 4;
    return (whole ? String(whole) : '') + (['', '¼', '½', '¾'][rest] || '');
  };
  function techOf(n) {
    const t = {};
    if (n.hasBend && n.bendPoints && n.bendPoints.length) {
      const q = Math.round(Math.max(...n.bendPoints.map((p) => p.value)));
      if (q > 0) t.bend = steps(q);
    }
    const so = n.slideOutType;
    if (so === 1 || so === 2) { t.slide = n.slideTarget && n.slideTarget.fret < n.fret ? 'down' : 'up'; t.slideTo = true; } // into the next note
    else if (so === 3 || so === 6) t.slide = 'up';
    else if (so === 4 || so === 5) t.slide = 'down';
    if (n.slideInType === 1) t.slideIn = 'up';
    else if (n.slideInType === 2) t.slideIn = 'down';
    if (n.hammerPullOrigin) t.hp = n.fret > n.hammerPullOrigin.fret ? 'h' : 'p';
    if (n.vibrato) t.vib = true;
    if (n.harmonicType) t.harm = true;
    return Object.keys(t).length ? t : null;
  }

  // The order the bars are played in (repeats, endings, D.C./D.S. jumps), each with its start tick and tempo changes
  function playOrder(at, settings, score) {
    const gen = new at.midi.MidiFileGenerator(score, settings, new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile()));
    gen.generate();
    return gen.tickLookup.masterBars;
  }

  function songOf(score, at, settings, trackIndex, bytes, lyricEdits) {
    const parts = partsOf(score);
    if (!parts.length) throw new Error('This Guitar Pro file has no part to play (only drums, or no notes).');
    const part = parts.find((p) => p.index === trackIndex) || defaultPart(parts);
    const track = score.tracks[part.index];
    const staff = track.staves[0];
    const nS = staff.tuning.length;
    const tuning = staff.tuning.slice().reverse(); // alphaTab lists the highest string first; Karambit the lowest
    const capo = staff.capo || 0;
    // keys and other unstringed parts: every staff (a piano's two are the right and left hands)
    const keyStaves = part.stringed ? null : track.staves.filter((st) => !st.isPercussion);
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

    const notes = [], bars = [], syls = [], measures = [], sylTicks = [], muted = [];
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
      if (keyStaves) keyStaves.forEach((st, si) => {
        const kb = st.bars[idx];
        if (kb) for (const voice of kb.voices) for (const beat of voice.beats) {
          if (beat.isRest || !beat.notes.length) continue;
          const t0 = mb.start + beat.playbackStart;
          const start = toSec(t0), end = toSec(t0 + beat.playbackDuration);
          for (const n of beat.notes) {
            if (n.isDead) continue;
            if (n.isTieDestination && n.tieOrigin && lastOf.has(n.tieOrigin.id)) {
              const k = lastOf.get(n.tieOrigin.id);
              k.dur = Math.max(k.dur, end - k.start - 0.01);
              lastOf.set(n.id, k);
              continue;
            }
            const midi = n.realValue;
            if (!(midi >= 0 && midi < 128)) continue;
            const k = { midi, start, dur: Math.max(0.05, (end - start) * 0.95), hand: keyStaves.length > 1 && si > 0 ? 'L' : 'R', vel: n.isGhost ? 50 : 84 };
            notes.push(k);
            lastOf.set(n.id, k);
          }
        }
      });
      const bar = keyStaves ? null : staff.bars[idx];
      if (bar) for (const voice of bar.voices) for (const beat of voice.beats) {
        if (beat.isRest || !beat.notes.length) continue;
        const t0 = mb.start + beat.playbackStart;
        const start = toSec(t0), end = toSec(t0 + beat.playbackDuration);
        for (const n of beat.notes) {
          if (n.isDead) {
            // a muted "x" has no pitch to listen for: kept apart, to be shown where it's played (song.muted)
            muted.push({ start, dur: Math.min(0.25, Math.max(0.05, end - start)), str: nS - n.string + 1, fret: n.fret + capo });
            continue;
          }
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
          const tech = techOf(n);
          if (tech) k.tech = tech;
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
            if (clean) {
              syls.push({ t: toSec(t0) + w * 0.01, end: toSec(t0 + beat.playbackDuration), text: clean, joinNext });
              sylTicks.push({ tick: mb.masterBar.start + beat.playbackStart + w, text: clean, joinNext }); // (where it's written, for the sheet)
            }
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
      guitar: part.stringed ? { tuning, capo, tab: true } : undefined,
      gp: { part: part.index, parts },
      measures,
      source: { kind: 'gp', bytes: new Uint8Array(bytes) }, // for drawing the whole tab (score view)
    };
    if (muted.length) {
      // A muted note written without a fret (0) is damped where the hand is: at the fret that string was last
      // played at (or is played at next), within a couple of seconds
      const byStr = new Map();
      for (const n of notes) if (n.str) (byStr.get(n.str) || byStr.set(n.str, []).get(n.str)).push(n);
      for (const m of muted) {
        if (m.fret !== capo) continue;
        const list = byStr.get(m.str) || [];
        let before = null, after = null;
        for (const n of list) { if (n.start <= m.start + 1e-6) before = n; else { after = n; break; } }
        const pick = before && m.start - before.start < 2 ? before : after && after.start - m.start < 2 ? after : null;
        if (pick) m.fret = pick.fret;
      }
      song.muted = muted.sort((a, b) => a.start - b.start || a.str - b.str);
    }
    if (syls.length && P.lyricsOut) Object.assign(song, P.lyricsOut(syls));
    try { pianoSheet(song, score, part.stringed ? staff : null, keyStaves, sylTicks, lyricEdits); } catch (e) { console.warn('No sheet music for this part:', e); }
    return song;
  }

  // Sheet music for the piano, written from this part's notes (a tab becomes a grand staff: below middle C on
  // the bass staff). The bars are written once each, in the file's order, so Karambit's bar list (song.measures,
  // which points at written bars) lines up with them and repeats jump back, just as on the tab.
  function pianoSheet(song, score, gtrStaff, keyStaves, sylTicks, lyricEdits) {
    if (!P.midiToScore) return;
    const QT = 960, notes = [], lastOf = new Map(), timeSigs = [], keySigs = [];
    let sig = '', key = '';
    for (const mb of score.masterBars) {
      const t0 = mb.start;
      let num = mb.timeSignatureNumerator, den = mb.timeSignatureDenominator;
      const len = mb.calculateDuration ? mb.calculateDuration() : (num * 4 * QT) / den;
      if (Math.abs(len - (num * 4 * QT) / den) > 1) { num = Math.max(1, Math.round(len / ((4 * QT) / den))); } // a pickup bar
      if (num + '/' + den !== sig) { timeSigs.push({ tick: t0, num, den }); sig = num + '/' + den; }
      const ks = mb.keySignature + ':' + mb.keySignatureType;
      if (ks !== key) { keySigs.push({ tick: t0, fifths: mb.keySignature | 0, minor: mb.keySignatureType === 1 }); key = ks; }
      const staves = gtrStaff ? [gtrStaff] : keyStaves || [];
      staves.forEach((st, si) => {
        const bar = st.bars[mb.index];
        if (bar) for (const voice of bar.voices) for (const beat of voice.beats) {
          if (beat.isRest || !beat.notes.length) continue;
          const on = t0 + beat.playbackStart, off = on + beat.playbackDuration;
          for (const n of beat.notes) {
            if (n.isDead) continue;
            if (n.isTieDestination && n.tieOrigin && lastOf.has(n.tieOrigin.id)) {
              const k = lastOf.get(n.tieOrigin.id);
              k.off = Math.max(k.off, off);
              lastOf.set(n.id, k);
              continue;
            }
            const midi = n.realValue;
            if (!(midi >= 0 && midi < 128)) continue;
            const hand = gtrStaff ? (midi < 60 ? 'L' : 'R') : keyStaves.length > 1 && si > 0 ? 'L' : 'R';
            const k = { midi, on, off, hand };
            notes.push(k);
            lastOf.set(n.id, k);
          }
        }
      });
    }
    if (!notes.length) return;
    // (to the last bar: a part that stops before the song ends gets bars of rest, so the bars still line up)
    const lastBar = score.masterBars[score.masterBars.length - 1];
    const endTick = lastBar ? lastBar.start + (lastBar.calculateDuration ? lastBar.calculateDuration() : 0) : 0;
    // The sheet's ticks are where things are written; a song second is where that bar is first played
    const firstPlay = new Map();
    for (const m of song.measures || []) if (!firstPlay.has(m.index)) firstPlay.set(m.index, m);
    const mbs = score.masterBars;
    const writtenSec = (tick) => {
      let lo = 0, hi = mbs.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (mbs[mid].start <= tick) lo = mid; else hi = mid - 1; }
      const m = firstPlay.get(mbs[lo].index);
      if (!m) return 0;
      const f = m.lenQ > 0 ? (tick - mbs[lo].start) / (m.lenQ * QT) : 0;
      return m.start + f * (m.end - m.start);
    };
    const convert = (items) => P.midiToScore({ tpq: QT, notes, timeSigs, keySigs, toSec: writtenSec, lyrics: sylTicks, lyricItems: items, endTick });
    let sheet = convert(lyricEdits || null);
    if (lyricEdits && !sheet) sheet = convert(null);
    if (!sheet || sheet.measures.length < score.masterBars.length) return; // the bars wouldn't line up
    song.xml = sheet.xml;
    song.autoSheet = true;
    song.staffMap = sheet.staffCount === 2 ? [{ part: 0, staff: 1 }, { part: 0, staff: 2 }] : [{ part: 0, staff: 1 }];
    // The words go under the notes too, and can be edited there (the lyrics editor), as for a MIDI file
    const barLyrics = (items) => {
      const out = P.lyricsOut ? P.lyricsOut(items.map((it) => ({ t: it.t, text: it.text, joinNext: it.joinNext, color: it.color || null, brk: it.brk }))) : {};
      song.lyrics = out.lyrics || [];
      song.lyricLines = out.lyricLines || [];
    };
    song.lyricItems = sheet.lyricItems;
    if (lyricEdits) barLyrics(sheet.lyricItems);
    song.applyLyrics = (items) => {
      const sh = convert(items);
      if (!sh) return;
      song.xml = sh.xml;
      song.lyricItems = sh.lyricItems;
      barLyrics(sh.lyricItems);
    };
  }

  P.GuitarPro = {
    isGuitarPro,
    // Every guitar part in the file: [{ index, name, strings, notes, bass }]
    parts(bytes) { return partsOf(load(bytes).score); },
    // The song for one part (trackIndex from parts(); left out: the main guitar part)
    // opts.lyricEdits: the words as edited in Karambit (in place of the file's)
    read(bytes, trackIndex, opts) {
      const { at, settings, score } = load(bytes);
      return songOf(score, at, settings, trackIndex, bytes, opts && opts.lyricEdits);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
