// Song loaders: Standard MIDI files (.mid), MusicXML (.musicxml/.xml) and compressed MusicXML (.mxl).
// Every loader returns the same shape:
//   { title, notes: [{ midi, start, dur, hand: 'R'|'L', vel, name? }], bars: [seconds] }
// Times are in seconds at 100% tempo.
(function () {
  const P = (window.PIANO = window.PIANO || {});

  const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  P.noteName = (midi) => SHARP_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
  P.isBlack = (midi) => [1, 3, 6, 8, 10].includes(midi % 12);
  // A song's parts besides the piano's two hands (a singer's melody, a violin...): hands 'M', 'M2', 'M3'...
  P.melodyId = (k) => (k ? 'M' + (k + 1) : 'M');
  P.isMelody = (hand) => typeof hand === 'string' && hand[0] === 'M';
  // General MIDI instrument families, for a track with no name
  const GM_FAMILY = ['Piano', 'Chromatic percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth effects', 'Ethnic', 'Percussion', 'Sound effects'];

  // ---------------------------------------------------------------- MIDI

  // The sustain pedal's marks ([{ t (seconds), kind: 'down' | 'up' | 'change' }]) as the stretches it is held down:
  // [[down, up], ...] in song seconds. A "change" lets it up and presses it again straight away.
  function pedalSpans(evs, endSec) {
    evs.sort((a, b) => a.t - b.t);
    const out = [];
    let down = null;
    for (const e of evs) {
      if (e.kind === 'down' || e.kind === 'change') {
        if (down != null && e.kind === 'change' && e.t - down > 0.02) out.push([down, e.t]);
        if (down == null || e.kind === 'change') down = e.t;
      } else if (down != null) {
        if (e.t - down > 0.02) out.push([down, e.t]);
        down = null;
      }
    }
    if (down != null && endSec - down > 0.02) out.push([down, endSec]);
    return out;
  }

  P.parseMidi = function (buffer, opts = {}) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let pos = 0;
    const str = (n) => {
      let s = '';
      for (let i = 0; i < n; i++) s += String.fromCharCode(u8[pos + i]);
      pos += n;
      return s;
    };
    const u32 = () => { const v = dv.getUint32(pos); pos += 4; return v; };
    const u16 = () => { const v = dv.getUint16(pos); pos += 2; return v; };
    const vlq = () => {
      let v = 0, b;
      do { b = u8[pos++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80 && pos < u8.length);
      return v;
    };

    if (str(4) !== 'MThd') throw new Error('This is not a MIDI file.');
    const hlen = u32();
    u16(); // format
    const ntrks = u16();
    const division = u16();
    pos = 8 + hlen;
    if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported.');
    const tpq = division;

    const tempos = [];
    const lyricEvents = [];
    const textEvents = [];
    const timeSigs = [];
    const keySigs = [];
    let copyright = '';
    const tracks = [];
    const chProgram = new Array(16).fill(0); // General MIDI program per channel (0 = piano)
    const pedalEvs = []; // the sustain pedal (controller 64): { tick, ch, down }

    for (let t = 0; t < ntrks && pos + 8 <= u8.length; t++) {
      const id = str(4);
      const len = u32();
      const end = Math.min(pos + len, u8.length);
      if (id !== 'MTrk') { pos = end; continue; }
      const track = { name: '', notes: [] };
      const open = new Map();
      let tick = 0, status = 0;
      while (pos < end) {
        tick += vlq();
        const b = u8[pos];
        if (b === 0xff) {
          pos++;
          const type = u8[pos++];
          const l = vlq();
          if (type === 0x51 && l === 3) tempos.push({ tick, uspq: (u8[pos] << 16) | (u8[pos + 1] << 8) | u8[pos + 2] });
          else if (type === 0x58 && l >= 2) timeSigs.push({ tick, num: u8[pos], den: Math.pow(2, u8[pos + 1]) });
          else if (type === 0x59 && l >= 2) keySigs.push({ tick, fifths: (u8[pos] << 24) >> 24, minor: u8[pos + 1] === 1 });
          else if (type === 0x05 && l) lyricEvents.push({ tick, bytes: u8.slice(pos, pos + l), track: t });
          else if (type === 0x01 && l) textEvents.push({ tick, bytes: u8.slice(pos, pos + l), track: t });
          else if (type === 0x02 && !copyright) copyright = new TextDecoder('latin1').decode(u8.subarray(pos, pos + l)).trim();
          else if ((type === 0x03 || type === 0x04) && !track.name) {
            // (names are usually UTF-8, "Piano à queue"; older files Latin-1)
            let nm;
            try { nm = new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(pos, pos + l)); } catch (e) { nm = new TextDecoder('latin1').decode(u8.subarray(pos, pos + l)); }
            track.name = nm.replace(/[\x00-\x1f]/g, '').trim();
          }
          pos += l;
          continue;
        }
        if (b === 0xf0 || b === 0xf7) { pos++; pos += vlq(); continue; }
        if (b & 0x80) { status = b; pos++; }
        const type = status & 0xf0;
        const ch = status & 0x0f;
        const d1 = u8[pos++];
        const d2 = type === 0xc0 || type === 0xd0 ? 0 : u8[pos++];
        if (type === 0xc0) chProgram[ch] = d1; // the instrument (General MIDI program) on this channel
        if (ch === 9) continue; // drums
        if (type === 0xb0 && d1 === 64) { pedalEvs.push({ tick, ch, down: d2 >= 64 }); continue; }
        const key = ch * 128 + d1;
        if (type === 0x90 && d2 > 0) {
          if (!open.has(key)) open.set(key, []);
          open.get(key).push({ tick, vel: d2 });
        } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
          const q = open.get(key);
          if (q && q.length) {
            const on = q.shift();
            track.notes.push({ midi: d1, ch, onTick: on.tick, offTick: tick, vel: on.vel });
          }
        }
      }
      for (const [key, q] of open) {
        for (const on of q) track.notes.push({ midi: key % 128, ch: key >> 7, onTick: on.tick, offTick: Math.max(tick, on.tick + tpq), vel: on.vel });
      }
      tracks.push(track);
      pos = end;
    }

    // Tempo map: ticks -> seconds
    tempos.sort((a, b) => a.tick - b.tick);
    const segs = [{ tick: 0, sec: 0, uspq: 500000 }];
    for (const tp of tempos) {
      const last = segs[segs.length - 1];
      const sec = last.sec + ((tp.tick - last.tick) * last.uspq) / tpq / 1e6;
      if (tp.tick === last.tick) last.uspq = tp.uspq;
      else segs.push({ tick: tp.tick, sec, uspq: tp.uspq });
    }
    const toSec = (tick) => {
      let s = segs[0];
      for (let i = 1; i < segs.length && segs[i].tick <= tick; i++) s = segs[i];
      return s.sec + ((tick - s.tick) * s.uspq) / tpq / 1e6;
    };

    // Split a single multi-channel track (format 0) into one group per channel.
    let groups = tracks.filter((tr) => tr.notes.length);
    if (groups.length === 1) {
      const chans = [...new Set(groups[0].notes.map((n) => n.ch))];
      if (chans.length > 1) {
        groups = chans.map((c) => ({ name: groups[0].name, notes: groups[0].notes.filter((n) => n.ch === c) }));
      }
    }

    const notes = [];
    const raw = []; // the same notes in ticks, for writing sheet music
    const avg = (g) => g.notes.reduce((s, n) => s + n.midi, 0) / g.notes.length;
    // A piano piece with other instruments (a singer's melody on a sax, a violin...): the piano's tracks are
    // the two hands, and each other instrument is a part of its own (hands 'M', 'M2', 'M3'...: see P.isMelody),
    // played for you in a colour of its own unless you turn it on
    for (const g of groups) {
      g.program = chProgram[g.notes[0].ch] || 0;
      g.keys = g.program <= 7 || /piano|pno|klavier|keys|keyboard|flügel/i.test(g.name);
      // ("Found: ..." tracks, from Song to parts: notes a detector found, each a part of its own, never the hands)
      g.found = /^found\b/i.test(g.name);
      if (g.found) g.keys = false;
    }
    const keyGroups = groups.filter((g) => g.keys);
    const melodyGroups = keyGroups.length && keyGroups.length < groups.length ? groups.filter((g) => !g.keys) : groups.filter((g) => g.found);
    const handGroups = melodyGroups.length ? groups.filter((g) => !melodyGroups.includes(g)) : groups;
    const melodies = melodyGroups.map((g, k) => ({ id: P.melodyId(k), name: g.name || GM_FAMILY[g.program >> 3] || 'Melody', program: g.program }));
    // (two parts with the same name: numbered)
    for (const m of melodies) { const same = melodies.filter((x) => x.name === m.name); if (same.length > 1) m.name += ' ' + (same.indexOf(m) + 1); }
    groups.forEach((g) => {
      const nm = g.name.toLowerCase();
      const i = handGroups.indexOf(g);
      let hand;
      if (i < 0) hand = melodies[melodyGroups.indexOf(g)].id;
      else if (handGroups.length === 1) hand = null; // split by pitch below
      else if (/left|\blh\b|bass|lower|links|gauche/.test(nm)) hand = 'L';
      else if (/right|\brh\b|treble|upper|melody|rechts|droite/.test(nm)) hand = 'R';
      else if (handGroups.length === 2) hand = avg(g) >= avg(handGroups[1 - i]) ? 'R' : 'L'; // (two tracks, names that don't say: the higher one)
      else if (i === 0) hand = 'R';
      else if (i === 1) hand = 'L';
      else hand = avg(g) >= 60 ? 'R' : 'L';
      for (const n of g.notes) {
        const start = toSec(n.onTick);
        notes.push({
          midi: n.midi,
          start,
          dur: Math.max(0.05, toSec(n.offTick) - start),
          hand: hand || (n.midi >= 60 ? 'R' : 'L'),
          vel: n.vel,
        });
        raw.push({ midi: n.midi, on: n.onTick, off: n.offTick, hand: hand || (n.midi >= 60 ? 'R' : 'L'), vel: n.vel });
      }
    });
    if (!notes.length) throw new Error('No notes found in this MIDI file.');

    // Bar lines from time signatures (default 4/4)
    const lastTick = Math.max(...groups.flatMap((g) => g.notes.map((n) => n.offTick)));
    timeSigs.sort((a, b) => a.tick - b.tick);
    const bars = [];
    let tick = 0, sigIdx = 0, sig = { num: 4, den: 4 };
    while (tick <= lastTick && bars.length < 5000) {
      while (sigIdx < timeSigs.length && timeSigs[sigIdx].tick <= tick) sig = timeSigs[sigIdx++];
      bars.push(toSec(tick));
      tick += Math.max(1, Math.round((sig.num * tpq * 4) / sig.den));
    }

    keySigs.sort((a, b) => a.tick - b.tick);
    const bpms = (tempos.length ? tempos : [{ uspq: 500000 }]).map((t) => 60e6 / t.uspq);
    const info = {
      bpm: bpms[0],
      bpmMin: Math.min(...bpms),
      bpmMax: Math.max(...bpms),
      time: timeSigs.length ? timeSigs[0].num + '/' + timeSigs[0].den : '',
      timeChanges: new Set(timeSigs.map((t) => t.num + '/' + t.den)).size > 1,
      key: keySigs.length ? keyName(keySigs[0].fifths, keySigs[0].minor ? 'minor' : 'major') : '',
      keyFifths: keySigs.length ? keySigs[0].fifths : null,
      keyMode: keySigs.length ? (keySigs[0].minor ? 'minor' : 'major') : '',
      keyChanges: new Set(keySigs.map((k) => k.fifths)).size > 1,
      rights: copyright,
      parts: [...new Set(groups.map((g) => g.name))].filter((n) => n && !/^(piano|pno\.?|track \d+|untitled)$/i.test(n)),
    };
    // tempo over time (song seconds), for showing the BPM at the current spot
    const tempoMap = segs.map((sg) => ({ t: sg.sec, bpm: 60e6 / sg.uspq }));
    // MIDI has no score of its own, so write one from the notes (see midi2xml.js). The lyrics go into
    // it too: the file's, or the ones edited in Karambit (opts.lyricEdits).
    // (the words' colours and staves, as Karambit's note editor saved them: one text event, not lyrics)
    let lyricStyle = null;
    for (let i = textEvents.length - 1; i >= 0; i--) {
      const s = new TextDecoder().decode(textEvents[i].bytes);
      if (!s.startsWith('karambit:lyrics ')) continue;
      try { lyricStyle = JSON.parse(s.slice(16)); } catch (e) { /* not readable: plain words */ }
      textEvents.splice(i, 1);
    }
    const syllables = midiLyrics(lyricEvents, textEvents, toSec);
    if (lyricStyle) {
      const byTick = new Map();
      for (const [tick, color, hand] of lyricStyle) { if (!byTick.has(tick)) byTick.set(tick, []); byTick.get(tick).push({ color: color || null, hand: hand || null }); }
      for (const y of syllables) { const st = byTick.get(y.tick); if (st && st.length) Object.assign(y, st.shift()); }
    }
    const convert = (items) => P.midiToScore({ tpq, notes: raw, timeSigs, keySigs, toSec, lyrics: syllables, lyricItems: items, melodies });
    let sheet = null;
    try {
      if (P.midiToScore) sheet = convert(opts.lyricEdits || null);
    } catch (e) {
      console.warn('Could not write sheet music for this MIDI file:', e);
    }
    const song = { title: (tracks[0] && tracks[0].name) || '', notes, bars, info, tempoMap };
    if (melodies.length) song.melodies = melodies;
    // the file as it is, in ticks, for the note editor (note-editor.js)
    song.ticks = { tpq, notes: raw, tempos, timeSigs, keySigs, lyrics: syllables, pedal: pedalEvs.filter((e) => e.ch === 0 || pedalEvs.every((x) => x.ch !== 0)) };
    // the sustain pedal, where the file has it: held while any channel holds it
    if (pedalEvs.length) {
      pedalEvs.sort((a, b) => a.tick - b.tick);
      const held = new Set(), evs = [];
      for (const e of pedalEvs) {
        const was = held.size > 0;
        if (e.down) held.add(e.ch); else held.delete(e.ch);
        if (was !== held.size > 0) evs.push({ t: toSec(e.tick), kind: held.size ? 'down' : 'up' });
      }
      const spans = pedalSpans(evs, Math.max(...notes.map((n) => n.start + n.dur)));
      if (spans.length) song.pedal = spans;
    }
    // Mostly guitar sounds (General MIDI 24-31), or tracks named for a guitar: a guitar song
    const all = tracks.flatMap((tr) => tr.notes.filter((n) => n.ch !== 9).map((n) => ({ gtr: chProgram[n.ch] >= 24 && chProgram[n.ch] <= 31, named: /guitar|gtr/i.test(tr.name || '') })));
    if (all.length && all.filter((x) => x.gtr || x.named).length >= all.length * 0.6) song.guitar = { tuning: null, tab: false };
    if (!sheet) return Object.assign(song, lyricsOut(syllables));
    Object.assign(song, { xml: sheet.xml, measures: sheet.measures, autoSheet: true });
    // (each other instrument is written as a part of its own above the piano, in the order drawn)
    const pp = sheet.melodies || 0;
    song.staffMap = melodies.slice(0, pp).map((m, k) => ({ part: k, staff: 1 }))
      .concat(sheet.staffCount === 2 ? [{ part: pp, staff: 1 }, { part: pp, staff: 2 }] : [{ part: pp, staff: 1 }]);
    // which staves each part (hand) is written on, so a part turned off can be left out of the sheet
    song.handStaves = { R: [pp], L: [sheet.staffCount === 2 ? pp + 1 : pp] };
    melodies.slice(0, pp).forEach((m, k) => (song.handStaves[m.id] = [k]));
    song.applyLyrics = (items) => {
      const sh = convert(items);
      song.xml = sh.xml;
      song.lyricItems = sh.lyricItems;
      setBarLyrics(song, sh.lyricItems);
    };
    song.lyricItems = sheet.lyricItems;
    setBarLyrics(song, sheet.lyricItems);
    return song;
  };

  // The lyrics bar's lines, from lyric items that already have their times (t, end)
  function setBarLyrics(song, syls) {
    const out = lyricsOut(syls.map((it) => ({ t: it.t, end: it.end, text: it.text, joinNext: it.joinNext, color: it.color || null, brk: it.brk })));
    song.lyrics = out.lyrics || [];
    song.lyricLines = out.lyricLines || [];
  }

  // MIDI lyrics: "lyric" events, or karaoke-style text events. A trailing "-" joins a syllable to the next;
  // "/" or "\\" at the start (or a line break) begins a new line.
  function midiLyrics(lyricEvents, textEvents, toSec) {
    // Lyrics are often copied into more than one track: use the track with the most of them.
    const bestTrack = (list) => {
      const byTrack = {};
      for (const e of list) (byTrack[e.track] = byTrack[e.track] || []).push(e);
      return Object.values(byTrack).sort((a, b) => b.length - a.length)[0] || [];
    };
    let evs = bestTrack(lyricEvents);
    if (evs.length < 4) {
      const best = bestTrack(textEvents);
      evs = best.length >= 8 ? best : evs;
    }
    // ...and drop exact repeats at the same moment (some files write each syllable twice)
    const seen = new Set();
    evs = evs.filter((e) => { const k = e.tick + ':' + e.bytes.join(','); if (seen.has(k)) return false; seen.add(k); return true; });
    const dec = (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('latin1').decode(b); } };
    const out = [];
    let brk = false;
    evs.sort((a, b) => a.tick - b.tick);
    for (const e of evs) {
      let s = dec(e.bytes).replace(/\x00/g, '');
      if (/^[@%]/.test(s)) continue; // karaoke file headers
      if (/^[\/\\]/.test(s)) { brk = true; s = s.slice(1); }
      const endsLine = /[\r\n]\s*$/.test(s);
      if (!s.trim()) { if (endsLine) brk = true; continue; }
      const startsWord = /^\s/.test(s);
      const t = s.replace(/[\r\n]+/g, ' ').trim();
      const joinNext = /[-]$/.test(t) && !/\s$/.test(s);
      if (out.length && startsWord && out[out.length - 1].joinNext) out[out.length - 1].joinNext = false;
      out.push({ t: toSec(e.tick), tick: e.tick, text: joinNext ? t.slice(0, -1) : t, joinNext: joinNext || (!/\s$/.test(s) && !endsLine), brk });
      brk = endsLine;
    }
    // a syllable only joins the next one if the next doesn't start a new word
    for (let i = 0; i < out.length - 1; i++) if (out[i + 1].brk) out[i].joinNext = false;
    if (out.length) out[out.length - 1].joinNext = false;
    return out;
  }

  // Key signature -> name. fifths: sharps (+) or flats (-). mode: 'major', 'minor' or '' (unknown).
  const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
  const MINOR = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
  const pretty = (n) => n.replace('#', '♯').replace(/b$/, '♭');
  function keyName(fifths, mode) {
    const i = Math.max(-7, Math.min(7, fifths)) + 7;
    const sig = fifths === 0 ? 'no sharps or flats' : Math.abs(fifths) + (fifths > 0 ? ' ♯' : ' ♭');
    if (mode === 'minor') return pretty(MINOR[i]) + ' minor (' + sig + ')';
    if (mode === 'major') return pretty(MAJOR[i]) + ' major (' + sig + ')';
    return pretty(MAJOR[i]) + ' major / ' + pretty(MINOR[i]) + ' minor (' + sig + ')';
  }
  P.keyName = keyName;

  // ---------------------------------------------------------------- MusicXML

  const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const kids = (el, name) => [...el.children].filter((c) => c.nodeName === name);
  const kid = (el, name) => [...el.children].find((c) => c.nodeName === name);
  const kidNum = (el, name, dflt) => {
    const c = kid(el, name);
    const v = c ? parseFloat(c.textContent) : NaN;
    return isNaN(v) ? dflt : v;
  };

  // What the score says about itself: composer, tempo, key, time signature...
  function xmlInfo(doc, partEls, temposQ, notes) {
    const txt = (el) => (el && el.textContent ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    const creator = (type) =>
      txt(doc.querySelector(`identification > creator[type="${type}"]`)) ||
      txt([...doc.querySelectorAll('credit')].find((c) => txt(c.querySelector('credit-type')) === type)?.querySelector('credit-words'));
    const first = partEls[0];
    const work = txt(doc.querySelector('work > work-title'));
    const movement = txt(doc.querySelector('movement-title'));
    const info = {
      composer: creator('composer'),
      arranger: creator('arranger'),
      lyricist: creator('lyricist') || creator('poet'),
      subtitle: creator('subtitle') || (work && movement && work !== movement ? movement : ''),
      rights: txt(doc.querySelector('identification > rights')),
      parts: [...doc.querySelectorAll('part-list > score-part > part-name')].map(txt).filter((n) => n && !/^(piano|pno\.?|part \d+)$/i.test(n)),
    };
    // tempo
    const bpms = temposQ.map((t) => t.bpm);
    if (bpms.length) Object.assign(info, { bpm: bpms[0], bpmMin: Math.min(...bpms), bpmMax: Math.max(...bpms) });
    for (const dir of first.querySelectorAll('direction')) {
      if (!dir.querySelector('metronome, sound[tempo]')) continue;
      const w = txt(dir.querySelector('words'));
      if (w && w.length < 40) info.tempoText = w;
      break;
    }
    // time signature
    const times = [...first.querySelectorAll('attributes > time')].filter((t) => t.querySelector('beats'))
      .map((t) => txt(t.querySelector('beats')) + '/' + txt(t.querySelector('beat-type')));
    if (times.length) { info.time = times[0]; info.timeChanges = new Set(times).size > 1; }
    const sym = first.querySelector('attributes > time')?.getAttribute('symbol');
    if (sym === 'common' && info.time === '4/4') info.time = '4/4 (common time)';
    if (sym === 'cut' && info.time === '2/2') info.time = '2/2 (cut time)';
    // key signature (when the score doesn't say major or minor, guess from the lowest final note)
    const keys = [...first.querySelectorAll('attributes > key')].filter((k) => k.querySelector('fifths'));
    if (keys.length) {
      const fifths = parseInt(txt(keys[0].querySelector('fifths')), 10) || 0;
      let mode = txt(keys[0].querySelector('mode')).toLowerCase();
      if (mode !== 'major' && mode !== 'minor' && notes.length) {
        const end = Math.max(...notes.map((n) => n.start));
        const bass = Math.min(...notes.filter((n) => n.start > end - 0.05).map((n) => n.midi)) % 12;
        const majorTonic = (((fifths * 7) % 12) + 12) % 12;
        mode = bass === majorTonic ? 'major' : bass === (majorTonic + 9) % 12 ? 'minor' : '';
      }
      info.key = keyName(fifths, mode);
      info.keyFifths = fifths;
      info.keyMode = mode;
      info.keyChanges = new Set(keys.map((k) => txt(k.querySelector('fifths')))).size > 1;
    }
    return info;
  }

  // Syllables -> lines of lyrics for the lyrics bar. Breaks at forced breaks, sentence ends, long pauses,
  // or when a line gets long; never inside a word.
  function lyricsOut(syls) {
    syls = syls.filter((s) => s.text).sort((a, b) => a.t - b.t);
    if (!syls.length) return {};
    for (let i = 0; i < syls.length; i++) {
      const nx = syls[i + 1];
      if (!(syls[i].end > syls[i].t)) syls[i].end = nx ? Math.min(nx.t, syls[i].t + 2) : syls[i].t + 1;
    }
    // words = syllables joined together
    const words = [];
    for (let i = 0; i < syls.length; ) {
      let j = i;
      while (j < syls.length - 1 && syls[j].joinNext && !syls[j + 1].brk) j++;
      const w = syls.slice(i, j + 1);
      words.push({ syls: w, len: w.reduce((n, x) => n + x.text.length, 0) + 1 });
      i = j + 1;
    }
    const MAX = 46;
    const lines = [];
    let line = []; // words
    const lenOf = (ws) => ws.reduce((n, w) => n + w.len, 0);
    const endsWith = (w, re) => re.test(w.syls[w.syls.length - 1].text);
    // a pause well beyond the song's usual gap between words marks the end of a phrase
    const gaps = words.slice(1).map((w, i) => w.syls[0].t - words[i].syls[0].t).filter((g) => g > 0).sort((x, y) => x - y);
    const median = gaps[Math.floor(gaps.length / 2)] || 0.5;
    const pause = Math.max(0.9, 2.5 * median);
    // lyric files start each line with a capital letter ("I", "I'm"... don't count)
    const capital = (w) => /^["'(¿¡]?[A-ZÀ-ÖØ-Þ]/.test(w.syls[0].text) && !/^["'(]?I(['’](m|d|ll|ve|s))?\b/.test(w.syls[0].text);
    // does a line start at word k? (forced break, sentence end, long pause, or a capital letter)
    const startsLine = (k) => {
      const w = words[k], prev = words[k - 1];
      if (!prev) return true;
      const gap = w.syls[0].t - prev.syls[0].t;
      return !!(w.syls[0].brk || endsWith(prev, /[.!?;:]["')\]]*$/) || w.syls[0].t - prev.syls[prev.syls.length - 1].end > 1.6 ||
        gap > pause || capital(w));
    };
    words.forEach((w, k) => {
      const prev = line[line.length - 1];
      if (prev && startsLine(k)) {
        lines.push(line); line = [];
      } else if (prev && lenOf(line) + w.len > MAX && !(lenOf(line) + w.len <= MAX + 8 && (k === words.length - 1 || startsLine(k + 1)))) {
        // (a line may run a little long if this word finishes the phrase, rather than leave it on its own)
        // too long: break after the last comma if there's one far enough in, otherwise here
        let cut = -1;
        for (let k = line.length - 1; k > 0; k--) if (endsWith(line[k - 1], /,["')\]]*$/) && lenOf(line.slice(0, k)) >= MAX * 0.3) { cut = k; break; }
        if (cut > 0) { lines.push(line.slice(0, cut)); line = line.slice(cut); } else { lines.push(line); line = []; }
      }
      line.push(w);
    });
    if (line.length) lines.push(line);
    // tidy up: a very short line (a held note split a phrase) joins the line before it when it fits
    for (let i = lines.length - 1; i > 0; i--) {
      const short = lenOf(lines[i]) < 14 && !lines[i][0].syls[0].brk;
      const prevShort = lenOf(lines[i - 1]) < 14;
      if ((short || prevShort) && !capital(lines[i][0]) && lenOf(lines[i - 1]) + lenOf(lines[i]) <= MAX + 4 && !endsWith(lines[i - 1][lines[i - 1].length - 1], /[.!?]["')]*$/)) {
        lines[i - 1] = lines[i - 1].concat(lines[i]);
        lines.splice(i, 1);
      }
    }
    for (let i = 0; i < lines.length; i++) lines[i] = lines[i].flatMap((w) => w.syls);
    const flat = [], lyricLines = [];
    lines.forEach((ln, li) => {
      lyricLines.push({ from: flat.length, to: flat.length + ln.length - 1 });
      ln.forEach((s, k) => flat.push({ t: s.t, end: s.end, text: s.text, joinNext: k < ln.length - 1 && !!s.joinNext, line: li, color: s.color || null }));
    });
    return { lyrics: flat, lyricLines };
  }
  P.lyricsOut = lyricsOut;

  P.parseMusicXML = function (text, opts = {}) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Could not read this MusicXML file.');
    const root = doc.documentElement;
    if (root.nodeName === 'score-timewise') throw new Error('Timewise MusicXML is not supported; export as standard (partwise) MusicXML.');
    if (root.nodeName !== 'score-partwise') throw new Error('This does not look like a MusicXML score.');

    const title =
      (doc.querySelector('work > work-title') || {}).textContent ||
      (doc.querySelector('movement-title') || {}).textContent ||
      '';

    const partEls = kids(root, 'part');
    if (!partEls.length) throw new Error('No parts found in this score.');

    // Pass 1: read every measure of every part relative to the measure start (in quarter notes).
    const parts = partEls.map((partEl) => {
      let divisions = 1;
      let staves = 1;
      let tuning = null; // a guitar part's open strings (MIDI, lowest string first), from its tab staff
      const measures = kids(partEl, 'measure').map((m) => {
        const notes = [];
        const tempos = [];
        const pedals = []; // the sustain pedal's marks: { q, kind }
        const lyrics = [];
        const heads = []; // the first note of each chord, for adding lyrics to: {q, durQ, staff, el}
        const rests = []; // rests, for words sung over silence: {q, durQ, staff, el, div, hidden, tuplet}
        let cursor = 0, maxCursor = 0, lastStart = 0;
        const barlines = { fwd: false, bwd: false, times: 2, endingStart: null, endingStop: false };
        for (const el of m.children) {
          switch (el.nodeName) {
            case 'attributes':
              divisions = kidNum(el, 'divisions', divisions);
              staves = Math.max(staves, kidNum(el, 'staves', 1));
              for (const sd of kids(el, 'staff-details')) {
                const st = kids(sd, 'staff-tuning');
                if (st.length < 4) continue;
                const t = [];
                for (const x of st) {
                  const line = parseInt(x.getAttribute('line'), 10);
                  const stp = (kid(x, 'tuning-step') || {}).textContent;
                  if (!(line > 0) || !(stp in STEP)) continue;
                  t[line - 1] = (kidNum(x, 'tuning-octave', 3) + 1) * 12 + STEP[stp] + Math.round(kidNum(x, 'tuning-alter', 0));
                }
                if (t.length >= 4 && t.every((v) => v > 0)) tuning = t;
              }
              break;
            case 'backup':
              cursor -= kidNum(el, 'duration', 0);
              break;
            case 'forward':
              cursor += kidNum(el, 'duration', 0);
              break;
            case 'direction':
            case 'sound': {
              const snd = el.nodeName === 'sound' ? el : el.querySelector('sound');
              let bpm = snd && parseFloat(snd.getAttribute('tempo'));
              if (!bpm) {
                const met = el.querySelector('metronome');
                if (met && (met.querySelector('beat-unit') || {}).textContent === 'quarter' && !met.querySelector('beat-unit-dot')) {
                  bpm = parseFloat((met.querySelector('per-minute') || {}).textContent);
                }
              }
              if (bpm > 0) tempos.push({ q: cursor / divisions, bpm });
              // the sustain pedal: a "Ped." mark (or a pedal line), or the playback hint on <sound>
              const at = (cursor + (el.nodeName === 'direction' ? kidNum(el, 'offset', 0) : 0)) / divisions;
              if (el.nodeName === 'direction') {
                for (const pd of el.querySelectorAll('direction-type > pedal')) {
                  const ty = pd.getAttribute('type');
                  const kind = ty === 'start' || ty === 'resume' ? 'down' : ty === 'stop' || ty === 'discontinue' ? 'up' : ty === 'change' ? 'change' : null;
                  if (kind) pedals.push({ q: at, kind });
                }
              }
              const dp = snd && snd.getAttribute('damper-pedal');
              if (dp && !(el.nodeName === 'direction' && el.querySelector('direction-type > pedal'))) {
                pedals.push({ q: at, kind: dp === 'yes' || parseFloat(dp) >= 50 ? 'down' : 'up' });
              }
              break;
            }
            case 'barline': {
              const rep = kid(el, 'repeat');
              if (rep) {
                if (rep.getAttribute('direction') === 'forward') barlines.fwd = true;
                if (rep.getAttribute('direction') === 'backward') {
                  barlines.bwd = true;
                  barlines.times = parseInt(rep.getAttribute('times'), 10) || 2;
                }
              }
              const end = kid(el, 'ending');
              if (end) {
                const type = end.getAttribute('type');
                if (type === 'start') barlines.endingStart = (end.getAttribute('number') || '1').split(/[,\s]+/).map(Number).filter(Boolean);
                if (type === 'stop' || type === 'discontinue') barlines.endingStop = true;
              }
              break;
            }
            case 'note': {
              if (kid(el, 'grace') || kid(el, 'cue')) break;
              const dur = kidNum(el, 'duration', 0);
              const isChord = !!kid(el, 'chord');
              const start = isChord ? lastStart : cursor;
              if (!isChord) { lastStart = cursor; cursor += dur; }
              const pitch = kid(el, 'pitch');
              const readLyrics = (staffNo) => kids(el, 'lyric').forEach((ly, li) => {
                const text = kids(ly, 'text').map((t) => t.textContent).join(kid(ly, 'elision') ? ' ' : '').trim();
                if (!text) return;
                const num = parseInt(ly.getAttribute('number'), 10);
                lyrics.push({ q: start / divisions, durQ: dur / divisions, verse: num > 0 ? num : li + 1, text, staff: staffNo, syllabic: (kid(ly, 'syllabic') || {}).textContent || 'single' });
              });
              if (kid(el, 'rest') && !isChord && dur > 0) {
                const staffNo = kidNum(el, 'staff', 1);
                rests.push({ q: start / divisions, durQ: dur / divisions, staff: staffNo, el, div: divisions,
                  hidden: el.getAttribute('print-object') === 'no', tuplet: !!kid(el, 'time-modification') });
                readLyrics(staffNo);
              }
              if (pitch && !kid(el, 'rest')) {
                const staffNo = kidNum(el, 'staff', 1);
                if (!isChord) heads.push({ q: start / divisions, durQ: dur / divisions, staff: staffNo, el });
                readLyrics(staffNo);
                const step = (kid(pitch, 'step') || {}).textContent;
                const alter = kidNum(pitch, 'alter', 0);
                const octave = kidNum(pitch, 'octave', 4);
                const ties = kids(el, 'tie').map((t) => t.getAttribute('type'));
                const tech = kid(kid(el, 'notations') || el, 'technical');
                const str = tech ? kidNum(tech, 'string', 0) : 0, fret = tech && kid(tech, 'fret') ? kidNum(tech, 'fret', -1) : -1;
                notes.push({
                  str: str > 0 && fret >= 0 ? str : undefined, fret: str > 0 && fret >= 0 ? fret : undefined,
                  q: start / divisions,
                  durQ: dur / divisions,
                  midi: (octave + 1) * 12 + STEP[step] + Math.round(alter),
                  name: step + (alter > 0 ? '#'.repeat(alter) : alter < 0 ? 'b'.repeat(-alter) : '') + octave,
                  staff: kidNum(el, 'staff', 1),
                  tieStart: ties.includes('start'),
                  tieStop: ties.includes('stop'),
                });
              }
              break;
            }
          }
          maxCursor = Math.max(maxCursor, cursor);
        }
        return { notes, tempos, pedals, lyrics, heads, rests, lenQ: maxCursor / divisions, barlines };
      });
      return { measures, staves, tuning, name: (partEl.ownerDocument.querySelector(`score-part[id="${partEl.getAttribute('id')}"] part-name`) || {}).textContent || '' };
    });

    // Pass 2: work out the order measures are played in (repeats and 1st/2nd endings), using the first part.
    const ref = parts[0].measures;
    const n = ref.length;
    const ending = new Array(n).fill(null);
    let curEnding = null;
    for (let i = 0; i < n; i++) {
      if (ref[i].barlines.endingStart) curEnding = ref[i].barlines.endingStart;
      ending[i] = curEnding;
      if (ref[i].barlines.endingStop) curEnding = null;
    }
    const order = [];
    {
      let i = 0, repStart = 0, pass = 1;
      while (i < n && order.length < 4000) {
        const b = ref[i].barlines;
        if (b.fwd && repStart !== i) { repStart = i; pass = 1; }
        if (ending[i] && !ending[i].includes(pass)) { i++; continue; }
        order.push(i);
        if (b.bwd && pass < b.times) { pass++; i = repStart; continue; }
        if (b.bwd || (ending[i] && b.endingStop)) { pass = 1; repStart = i + 1; }
        i++;
      }
    }

    // Pass 3: lay the measures out on one timeline (in quarter notes), merging tied notes.
    const notesQ = [];
    const temposQ = [];
    const pedalsQ = [];
    const barsQ = [];
    let qPos = 0;
    const openTies = new Map();
    const totalParts = parts.length;
    const placed = [];
    const lyricsQ = [];
    const timesPlayed = new Map();
    for (const mi of order) {
      const pass = (timesPlayed.get(mi) || 0) + 1;
      timesPlayed.set(mi, pass);
      barsQ.push(qPos);
      const placedMeasure = { mi, q: qPos, len: 0, pass };
      placed.push(placedMeasure);
      let len = 0;
      parts.forEach((part, pi) => {
        const m = part.measures[mi];
        if (!m) return;
        len = Math.max(len, m.lenQ);
        for (const t of m.tempos) temposQ.push({ q: qPos + t.q, bpm: t.bpm });
        for (const pd of m.pedals) pedalsQ.push({ q: qPos + pd.q, kind: pd.kind });
        for (const ly of m.lyrics) lyricsQ.push({ ...ly, mq: ly.q, q: qPos + ly.q, mi, part: pi, pass });
        for (const nt of m.notes) {
          const absQ = qPos + nt.q;
          const key = pi + ':' + nt.midi;
          const prev = openTies.get(key);
          if (nt.tieStop && prev && Math.abs(prev.q + prev.durQ - absQ) < 0.01) {
            prev.durQ = absQ + nt.durQ - prev.q;
            if (!nt.tieStart) openTies.delete(key);
            continue;
          }
          let hand;
          if (part.staves >= 2) hand = nt.staff >= 2 ? 'L' : 'R';
          else if (totalParts === 1) hand = 'R';
          else hand = null; // decided below by the part's average pitch
          const note = { q: absQ, durQ: nt.durQ, midi: nt.midi, name: nt.name, hand, part: pi, str: nt.str, fret: nt.fret };
          notesQ.push(note);
          if (nt.tieStart) openTies.set(key, note);
          else openTies.delete(key);
        }
      });
      placedMeasure.len = len || 4;
      qPos += len || 4;
    }
    if (!notesQ.length) throw new Error('No notes found in this score.');

    // Single-staff parts in a multi-part score: higher parts go to the right hand. Beside a piano (a part on
    // two staves) each is a part of its own instead: a singer's line, a violin... (played for you)
    const pianoPart = parts.some((p) => p.staves >= 2) && !parts.some((p) => p.tuning);
    const melodyOf = new Map(); // part index -> melody
    if (pianoPart) parts.forEach((p, pi) => {
      if (p.staves < 2 && notesQ.some((x) => x.part === pi)) melodyOf.set(pi, { id: P.melodyId(melodyOf.size), name: p.name || 'Melody' });
    });
    const partAvg = {};
    for (const nq of notesQ) {
      if (nq.hand) continue;
      if (melodyOf.has(nq.part)) { nq.hand = melodyOf.get(nq.part).id; continue; }
      if (!(nq.part in partAvg)) {
        const ps = notesQ.filter((x) => x.part === nq.part);
        partAvg[nq.part] = ps.reduce((s, x) => s + x.midi, 0) / ps.length;
      }
      nq.hand = partAvg[nq.part] >= 60 ? 'R' : 'L';
    }

    // Tempo map (quarter notes -> seconds)
    temposQ.sort((a, b) => a.q - b.q);
    const segs = [{ q: 0, sec: 0, bpm: temposQ.length && temposQ[0].q < 0.01 ? temposQ[0].bpm : 100 }];
    for (const tp of temposQ) {
      const last = segs[segs.length - 1];
      if (Math.abs(tp.q - last.q) < 1e-6) { last.bpm = tp.bpm; continue; }
      segs.push({ q: tp.q, sec: last.sec + ((tp.q - last.q) * 60) / last.bpm, bpm: tp.bpm });
    }
    const toSec = (q) => {
      let s = segs[0];
      for (let i = 1; i < segs.length && segs[i].q <= q; i++) s = segs[i];
      return s.sec + ((q - s.q) * 60) / s.bpm;
    };

    const notes = notesQ
      .filter((x) => x.durQ > 0)
      .map((x) => {
        const start = toSec(x.q);
        const n = { midi: x.midi, name: x.name, start, dur: Math.max(0.05, toSec(x.q + x.durQ) - start), hand: x.hand, vel: 80 };
        if (x.str) { n.str = x.str; n.fret = x.fret; }
        return n;
      });
    // "measures" ties song time to the written score, so the sheet view can follow along (repeats included).
    const measures = placed.map((p) => ({ index: p.mi, start: toSec(p.q), end: toSec(p.q + p.len), lenQ: p.len }));
    const tempoMap = temposQ.length ? segs.map((sg) => ({ t: sg.sec, bpm: sg.bpm })) : [];
    const song = { title: title.trim(), notes, bars: barsQ.map(toSec), measures, xml: text, info: xmlInfo(doc, partEls, temposQ, notes), tempoMap };
    if (melodyOf.size) song.melodies = [...melodyOf.values()];
    if (pedalsQ.length) {
      const spans = pedalSpans(pedalsQ.map((pd) => ({ t: toSec(pd.q), kind: pd.kind })), toSec(qPos));
      if (spans.length) song.pedal = spans;
    }
    // A guitar score: a tab staff (strings and frets), or a part named for a guitar
    const tabPart = parts.find((p) => p.tuning);
    if (tabPart || notes.some((n) => n.str) || parts.some((p) => /guitar|gtr|ukulele|banjo/i.test(p.name))) {
      song.guitar = { tuning: tabPart ? tabPart.tuning.slice() : null, tab: notes.some((n) => n.str) };
    }

    // Lyrics as items tied to the score (bar mi, beat q, staff g, verse), so they can be edited.
    let base = 0;
    parts.forEach((p) => { p.base = base; base += p.staves; });
    song.staffMap = parts.flatMap((p, pi) => Array.from({ length: p.staves }, (_, k) => ({ part: pi, staff: k + 1 })));
    // which staves each part (hand) is written on, so a part turned off can be left out of the sheet
    song.handStaves = {};
    song.staffMap.forEach((sm, g) => {
      const p = parts[sm.part];
      const h = melodyOf.has(sm.part) ? melodyOf.get(sm.part).id : p.staves >= 2 ? (sm.staff === 1 ? 'R' : 'L') : partAvg[sm.part] != null ? (partAvg[sm.part] >= 60 ? 'R' : 'L') : 'R';
      (song.handStaves[h] = song.handStaves[h] || []).push(g);
    });
    const headAt = (it) => {
      const m = parts[it.part] && parts[it.part].measures[it.mi];
      if (!m) return null;
      return m.heads.find((h) => Math.abs(h.q - it.q) < 1e-3 && h.staff === it.staff) || m.heads.find((h) => Math.abs(h.q - it.q) < 1e-3) || null;
    };
    // the rest a word sung over silence falls in (on its own staff, a visible rest if there is one)
    const restAt = (it) => {
      const m = parts[it.part] && parts[it.part].measures[it.mi];
      if (!m) return null;
      const inside = m.rests.filter((r) => r.staff === it.staff && r.q <= it.q + 1e-3 && it.q < r.q + r.durQ - 1e-3);
      return inside.find((r) => !r.hidden) || inside[0] || null;
    };
    const apply = (items, rewriteXml) => {
      for (const it of items) {
        const map = song.staffMap[it.g] || song.staffMap[0];
        if (it.part == null) it.part = map.part;
        if (it.staff == null) it.staff = map.staff;
        const h = headAt(it);
        if (h) { if (!it.durQ) it.durQ = h.durQ; }
        else { const r = restAt(it); if (r) it.durQ = r.q + r.durQ - it.q; } // a word over silence lasts to the rest's end
      }
      song.lyricItems = items;
      setBarLyrics(song, xmlLyricTimes(items, placed, toSec));
      if (rewriteXml) song.xml = writeXmlLyrics(doc, items, headAt, restAt);
    };
    song.applyLyrics = (items) => apply(items, true);
    apply(opts.lyricEdits || xmlFileLyrics(lyricsQ, parts), !!opts.lyricEdits);
    return song;
  };

  // The file's lyrics as items: the part with the most words, every verse
  function xmlFileLyrics(lyricsQ, parts) {
    if (!lyricsQ.length) return [];
    const count = {};
    for (const ly of lyricsQ) count[ly.part] = (count[ly.part] || 0) + 1;
    const part = +Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const seen = new Set(), out = [];
    for (const ly of lyricsQ) {
      if (ly.part !== part) continue;
      const key = ly.mi + ':' + ly.mq.toFixed(4) + ':' + ly.staff + ':' + ly.verse;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        mi: ly.mi, q: Math.round(ly.mq * 1e4) / 1e4, g: parts[part].base + ly.staff - 1, part, staff: ly.staff, verse: ly.verse,
        text: ly.text, joinNext: ly.syllabic === 'begin' || ly.syllabic === 'middle', color: null, durQ: ly.durQ,
      });
    }
    return out;
  }

  // Lyric items -> sung syllables in time. Where a note has several verses, verse N is sung the Nth time through.
  function xmlLyricTimes(items, placed, toSec) {
    const byMi = new Map();
    for (const it of items) {
      if (!byMi.has(it.mi)) byMi.set(it.mi, []);
      byMi.get(it.mi).push(it);
    }
    const out = [];
    for (const p of placed) {
      const list = byMi.get(p.mi);
      if (!list) continue;
      const spots = new Map();
      for (const it of list) {
        const k = it.q.toFixed(4) + ':' + it.g;
        if (!spots.has(k)) spots.set(k, []);
        spots.get(k).push(it);
      }
      for (const group of spots.values()) {
        const low = group.reduce((a, b) => ((a.verse || 1) <= (b.verse || 1) ? a : b));
        const it = group.find((g) => (g.verse || 1) === p.pass) || low;
        out.push({ t: toSec(p.q + it.q), end: it.durQ ? toSec(p.q + it.q + it.durQ) : undefined, text: it.text, joinNext: it.joinNext, color: it.color || null });
      }
    }
    return out;
  }

  // Put the edited lyrics into the MusicXML (in place of the file's), for the sheet view.
  // Works on a copy of the file, so rests split for words can be put back when the words go.
  function writeXmlLyrics(doc, items, headAt, restAt) {
    const orig = [...doc.getElementsByTagName('note')];
    const copy = doc.cloneNode(true);
    const twin = new Map();
    [...copy.getElementsByTagName('note')].forEach((el, i) => twin.set(orig[i], el));
    for (const l of [...copy.getElementsByTagName('lyric')]) l.remove();
    const prevJoins = new Map();
    const splits = new Map(); // rest -> [{at (quarters into the rest), ly}]
    const sorted = items.slice().sort((a, b) => a.mi - b.mi || a.q - b.q);
    for (const it of sorted) {
      const h = headAt(it);
      const r = h ? null : restAt(it);
      if (!h && !r) continue;
      const key = it.part + ':' + it.staff + ':' + (it.verse || 1);
      const pj = prevJoins.get(key);
      prevJoins.set(key, it.joinNext);
      const ly = copy.createElement('lyric');
      ly.setAttribute('number', String(it.verse || 1));
      const sy = copy.createElement('syllabic');
      sy.textContent = pj ? (it.joinNext ? 'middle' : 'end') : it.joinNext ? 'begin' : 'single';
      const tx = copy.createElement('text');
      tx.textContent = it.text;
      ly.append(sy, tx);
      if (h) addLyric(twin.get(h.el), ly);
      else {
        if (!splits.has(r)) splits.set(r, []);
        splits.get(r).push({ at: it.q - r.q, ly });
      }
    }
    for (const [r, words] of splits) splitRest(twin.get(r.el), r, words);
    const out = new XMLSerializer().serializeToString(copy);
    // the sheet view only takes text that starts with the XML header, which a copied document loses
    return /^\s*<\?xml/.test(out) ? out : '<?xml version="1.0" encoding="UTF-8"?>' + out;
  }

  function addLyric(el, ly) {
    const after = [...el.children].find((c) => c.nodeName === 'play' || c.nodeName === 'listen' || c.nodeName === 'footnote' || c.nodeName === 'level');
    el.insertBefore(ly, after || null);
  }

  // Rest lengths in quarter notes -> [type, dots], longest first
  const REST_VALUES = [[4, 'whole', 0], [3, 'half', 1], [2, 'half', 0], [1.5, 'quarter', 1], [1, 'quarter', 0], [0.75, 'eighth', 1],
    [0.5, 'eighth', 0], [0.375, '16th', 1], [0.25, '16th', 0], [0.125, '32nd', 0], [0.0625, '64th', 0]];
  function restValues(len) {
    const out = [];
    for (const [v, type, dots] of REST_VALUES) while (len >= v - 1e-6 && out.length < 16) { out.push({ v, type, dots }); len -= v; }
    return len > 1e-6 ? null : out;
  }

  // Break a rest into shorter rests so each word starts on one, and hang the words on them
  function splitRest(el, r, words) {
    words.sort((a, b) => a.at - b.at);
    const cuts = [...new Set(words.map((w) => Math.round(w.at * 1e4) / 1e4))].filter((x) => x > 1e-6 && x < r.durQ - 1e-6);
    const bounds = [0, ...cuts, r.durQ];
    const plan = [];
    let ok = !r.tuplet;
    for (let k = 0; ok && k + 1 < bounds.length; k++) {
      const vals = restValues(bounds[k + 1] - bounds[k]);
      if (!vals || vals.some((x) => Math.abs(x.v * r.div - Math.round(x.v * r.div)) > 1e-6)) ok = false;
      else vals.forEach((x, j) => plan.push({ ...x, word: j === 0 ? bounds[k] : null }));
    }
    if (!ok || !cuts.length) {
      // can't be split cleanly (or needn't be): the words that start with the rest go on it
      for (const w of words) if (w.at < 1e-6) addLyric(el, w.ly);
      return;
    }
    const parent = el.parentNode;
    for (const p of plan) {
      const n = el.cloneNode(true);
      for (const c of [...n.children]) if (c.nodeName === 'type' || c.nodeName === 'dot' || c.nodeName === 'lyric') c.remove();
      const rest = [...n.children].find((c) => c.nodeName === 'rest');
      if (rest) rest.removeAttribute('measure');
      const dur = [...n.children].find((c) => c.nodeName === 'duration');
      if (dur) dur.textContent = String(Math.round(p.v * r.div));
      // <type> and <dot> go straight after <voice> (or <duration>/<tie> if there's no voice)
      const anchor = [...n.children].reverse().find((c) => c.nodeName === 'voice' || c.nodeName === 'tie' || c.nodeName === 'duration');
      const ref = anchor ? anchor.nextSibling : null;
      const type = n.ownerDocument.createElement('type');
      type.textContent = p.type;
      n.insertBefore(type, ref);
      for (let d = 0; d < p.dots; d++) n.insertBefore(n.ownerDocument.createElement('dot'), ref);
      if (p.word != null) for (const w of words) if (Math.abs(w.at - p.word) < 1e-4) addLyric(n, w.ly);
      parent.insertBefore(n, el);
    }
    el.remove();
  }

  // ---------------------------------------------------------------- .mxl (zipped MusicXML)

  async function unzip(buffer) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This .mxl file is not a valid compressed MusicXML file.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const offset = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
      entries[name] = { method, csize, offset };
      p += 46 + nlen + elen + clen;
    }
    async function read(name) {
      const e = entries[name];
      if (!e) return null;
      const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
      const raw = u8.subarray(start, start + e.csize);
      if (e.method === 0) return decodeText(raw);
      if (e.method === 8) {
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return decodeText(new Uint8Array(await new Response(stream).arrayBuffer()));
      }
      throw new Error('Unsupported compression in .mxl file.');
    }
    return { names: Object.keys(entries), read };
  }

  function decodeText(u8) {
    if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
    if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
    return new TextDecoder('utf-8').decode(u8);
  }
  P.decodeText = decodeText;

  P.parseMxl = async function (buffer, opts) {
    const zip = await unzip(buffer);
    let rootPath = null;
    const container = await zip.read('META-INF/container.xml');
    if (container) {
      const m = container.match(/full-path\s*=\s*"([^"]+)"/);
      if (m) rootPath = m[1];
    }
    if (!rootPath) rootPath = zip.names.find((nm) => /\.(xml|musicxml)$/i.test(nm) && !nm.startsWith('META-INF'));
    const xml = rootPath && (await zip.read(rootPath));
    if (!xml) throw new Error('No score found inside this .mxl file.');
    return P.parseMusicXML(xml, opts);
  };
})();
