// Song loaders: Standard MIDI files (.mid), MusicXML (.musicxml/.xml) and compressed MusicXML (.mxl).
// Every loader returns the same shape:
//   { title, notes: [{ midi, start, dur, hand: 'R'|'L', vel, name? }], bars: [seconds] }
// Times are in seconds at 100% tempo.
(function () {
  const P = (window.PIANO = window.PIANO || {});

  const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  P.noteName = (midi) => SHARP_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
  P.isBlack = (midi) => [1, 3, 6, 8, 10].includes(midi % 12);

  // ---------------------------------------------------------------- MIDI

  P.parseMidi = function (buffer) {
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
    const timeSigs = [];
    const keySigs = [];
    let copyright = '';
    const tracks = [];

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
          else if (type === 0x02 && !copyright) copyright = new TextDecoder('latin1').decode(u8.subarray(pos, pos + l)).trim();
          else if ((type === 0x03 || type === 0x04) && !track.name) {
            track.name = new TextDecoder('latin1').decode(u8.subarray(pos, pos + l)).replace(/[\x00-\x1f]/g, '').trim();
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
        if (ch === 9) continue; // drums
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
    const avg = (g) => g.notes.reduce((s, n) => s + n.midi, 0) / g.notes.length;
    groups.forEach((g, i) => {
      const nm = g.name.toLowerCase();
      let hand;
      if (groups.length === 1) hand = null; // split by pitch below
      else if (/left|\blh\b|bass|links|gauche/.test(nm)) hand = 'L';
      else if (/right|\brh\b|treble|melody|rechts|droite/.test(nm)) hand = 'R';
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
      keyChanges: new Set(keySigs.map((k) => k.fifths)).size > 1,
      rights: copyright,
      parts: [...new Set(groups.map((g) => g.name))].filter((n) => n && !/^(piano|pno\.?|track \d+|untitled)$/i.test(n)),
    };
    // tempo over time (song seconds), for showing the BPM at the current spot
    const tempoMap = segs.map((sg) => ({ t: sg.sec, bpm: 60e6 / sg.uspq }));
    return { title: (tracks[0] && tracks[0].name) || '', notes, bars, info, tempoMap };
  };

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
      info.keyChanges = new Set(keys.map((k) => txt(k.querySelector('fifths')))).size > 1;
    }
    return info;
  }

  P.parseMusicXML = function (text) {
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
      const measures = kids(partEl, 'measure').map((m) => {
        const notes = [];
        const tempos = [];
        let cursor = 0, maxCursor = 0, lastStart = 0;
        const barlines = { fwd: false, bwd: false, times: 2, endingStart: null, endingStop: false };
        for (const el of m.children) {
          switch (el.nodeName) {
            case 'attributes':
              divisions = kidNum(el, 'divisions', divisions);
              staves = Math.max(staves, kidNum(el, 'staves', 1));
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
              if (pitch && !kid(el, 'rest')) {
                const step = (kid(pitch, 'step') || {}).textContent;
                const alter = kidNum(pitch, 'alter', 0);
                const octave = kidNum(pitch, 'octave', 4);
                const ties = kids(el, 'tie').map((t) => t.getAttribute('type'));
                notes.push({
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
        return { notes, tempos, lenQ: maxCursor / divisions, barlines };
      });
      return { measures, staves };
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
    const barsQ = [];
    let qPos = 0;
    const openTies = new Map();
    const totalParts = parts.length;
    const placed = [];
    for (const mi of order) {
      barsQ.push(qPos);
      const placedMeasure = { mi, q: qPos, len: 0 };
      placed.push(placedMeasure);
      let len = 0;
      parts.forEach((part, pi) => {
        const m = part.measures[mi];
        if (!m) return;
        len = Math.max(len, m.lenQ);
        for (const t of m.tempos) temposQ.push({ q: qPos + t.q, bpm: t.bpm });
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
          const note = { q: absQ, durQ: nt.durQ, midi: nt.midi, name: nt.name, hand, part: pi };
          notesQ.push(note);
          if (nt.tieStart) openTies.set(key, note);
          else openTies.delete(key);
        }
      });
      placedMeasure.len = len || 4;
      qPos += len || 4;
    }
    if (!notesQ.length) throw new Error('No notes found in this score.');

    // Single-staff parts in a multi-part score: higher parts go to the right hand.
    const partAvg = {};
    for (const nq of notesQ) {
      if (nq.hand) continue;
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
        return { midi: x.midi, name: x.name, start, dur: Math.max(0.05, toSec(x.q + x.durQ) - start), hand: x.hand, vel: 80 };
      });
    // "measures" ties song time to the written score, so the sheet view can follow along (repeats included).
    const measures = placed.map((p) => ({ index: p.mi, start: toSec(p.q), end: toSec(p.q + p.len), lenQ: p.len }));
    const tempoMap = temposQ.length ? segs.map((sg) => ({ t: sg.sec, bpm: sg.bpm })) : [];
    return { title: title.trim(), notes, bars: barsQ.map(toSec), measures, xml: text, info: xmlInfo(doc, partEls, temposQ, notes), tempoMap };
  };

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

  P.parseMxl = async function (buffer) {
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
    return P.parseMusicXML(xml);
  };
})();
