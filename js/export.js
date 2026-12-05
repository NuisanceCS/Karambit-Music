// Export: the open song saved as files other apps use, from one menu (the Export button, beside Video).
// Piano: sheet music as a PDF, MIDI and MusicXML, with either hand left out if wanted. Guitar: the tab as a
// PDF, a Guitar Pro file, MIDI and plain-text tab (a chord sheet for chord songs). Words: the lyrics as text, and
// as subtitles (.srt) timed to the song. Everything is the song as it is in Karambit: moved to another key, with
// its edited words. Files go to the Downloads folder.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const S = () => P.app.state;
  const esc = (s) => P.app.esc(s);
  let open = false, wired = false;
  const hands = { R: true, L: true }; // which hands the piano exports keep

  // ---------------------------------------------------------------- saving
  const safe = (t) => String(t || 'Song').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Song';
  function songName() {
    const b = S().baseSong;
    const part = b.gp && b.gp.parts.length > 1 ? ' - ' + ((b.gp.parts.find((p) => p.index === b.gp.part) || {}).name || '') : '';
    return safe((b.title || 'Song') + part);
  }
  function download(data, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    P.app.showToast('Saved <b>' + esc(name) + '</b> to your Downloads folder.', 4500);
  }
  const handLabel = () => (hands.R && hands.L ? '' : hands.R ? 'Right hand' : 'Left hand');

  // ---------------------------------------------------------------- MIDI
  const TPQ = 480;
  function vlq(n) {
    n = Math.max(0, Math.round(n));
    const b = [n & 0x7f];
    while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80);
    return b;
  }
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const bytesOf = (s) => Array.from(new TextEncoder().encode(s));
  const meta = (type, data) => [0xff, type, ...vlq(data.length), ...data];
  function trackChunk(events) {
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const out = [];
    let last = 0;
    for (const e of events) {
      for (const x of vlq(e.tick - last)) out.push(x);
      for (const x of e.data) out.push(x);
      last = e.tick;
    }
    out.push(0, 0xff, 0x2f, 0);
    return [0x4d, 0x54, 0x72, 0x6b, ...u32(out.length)].concat(out);
  }
  // song time (seconds) -> ticks, following the song's tempo changes
  function tickClock(song) {
    let map = song.tempoMap && song.tempoMap.length ? song.tempoMap.slice().sort((a, b) => a.t - b.t) : [{ t: 0, bpm: (song.info && song.info.bpm) || 120 }];
    if (map[0].t > 0) map = [{ t: 0, bpm: map[0].bpm }].concat(map);
    let acc = 0;
    const seg = map.map((m, i) => {
      if (i) acc += ((m.t - map[i - 1].t) * map[i - 1].bpm * TPQ) / 60;
      return { t: m.t, bpm: m.bpm, tick: acc };
    });
    const toTick = (t) => {
      t = Math.max(0, t);
      let i = seg.length - 1;
      while (i > 0 && seg[i].t > t) i--;
      return Math.round(seg[i].tick + ((t - seg[i].t) * seg[i].bpm * TPQ) / 60);
    };
    return { seg, toTick };
  }
  // groups: [{ name, program, notes }]; lyrics go with the first group
  function midiFile(song, groups, lyrics) {
    const { seg, toTick } = tickClock(song);
    const info = song.info || {};
    const head = [];
    head.push({ tick: 0, order: 0, data: meta(0x03, bytesOf(song.title || 'Song')) });
    for (const s of seg) head.push({ tick: Math.round(s.tick), order: 1, data: meta(0x51, [((6e7 / s.bpm) >> 16) & 255, ((6e7 / s.bpm) >> 8) & 255, Math.round(6e7 / s.bpm) & 255]) });
    const [num, den] = (info.time || '4/4').split('/').map(Number);
    if (num && den) head.push({ tick: 0, order: 2, data: meta(0x58, [num, Math.round(Math.log2(den)), 24, 8]) });
    const key = S().musicKey;
    if (key) head.push({ tick: 0, order: 3, data: meta(0x59, [key.fifths & 255, key.minor ? 1 : 0]) });
    const chunks = [trackChunk(head)];
    groups.forEach((g, gi) => {
      const ch = gi >= 9 ? gi + 1 : gi; // (channel 10 is the drums)
      const ev = [{ tick: 0, order: 0, data: meta(0x03, bytesOf(g.name)) }, { tick: 0, order: 1, data: [0xc0 | ch, g.program & 127] }];
      for (const n of g.notes) {
        const a = toTick(n.start), b = Math.max(a + 1, toTick(n.start + n.dur));
        const m = Math.max(0, Math.min(127, n.midi)), v = Math.max(1, Math.min(127, Math.round(n.vel || 80)));
        ev.push({ tick: a, order: 3, data: [0x90 | ch, m, v] });
        ev.push({ tick: b, order: 2, data: [0x80 | ch, m, 0] }); // (a note ends before the next one starts on the same tick)
      }
      if (gi === 0 && lyrics) for (const l of lyrics) ev.push({ tick: toTick(l.t), order: 1, data: meta(0x05, bytesOf(l.text + (l.joinNext ? '-' : ' '))) });
      chunks.push(trackChunk(ev));
    });
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, chunks.length, (TPQ >> 8) & 255, TPQ & 255];
    return new Uint8Array(header.concat(...chunks));
  }

  // ---------------------------------------------------------------- one hand's sheet music
  // The staff of a piano part's grand staff that isn't wanted (1 the right hand's, 2 the left's) taken out of the
  // MusicXML: its notes, clef and words go, and the notes left keep their places in the bar.
  function keepStaff(xml, keep) {
    return xml.replace(/<part\s[^>]*>[\s\S]*?<\/part>/g, (part) => {
      if (!/<staves>\s*2\s*<\/staves>/.test(part)) return part; // (one staff: left as it is)
      return part.replace(/(<measure\b[^>]*>)([\s\S]*?)(<\/measure>)/g, (all, open, body, close) => open + oneStaff(body, keep) + close);
    });
  }
  function oneStaff(body, keep) {
    const tok = /<([a-zA-Z][\w-]*)\b[^>]*\/>|<([a-zA-Z][\w-]*)\b[^>]*>[\s\S]*?<\/\2>/g;
    const num = (el, tag) => { const m = new RegExp(`<${tag}>\\s*(-?[\\d.]+)\\s*</${tag}>`).exec(el); return m ? +m[1] : 0; };
    const staffOf = (el) => { const m = /<staff>\s*(\d+)\s*<\/staff>/.exec(el); return m ? +m[1] : 0; };
    const out = [];
    let pos = 0, outPos = 0, lastStart = 0, headKept = false;
    const moveTo = (t) => {
      if (t > outPos) out.push(`<forward><duration>${t - outPos}</duration></forward>`);
      else if (t < outPos) out.push(`<backup><duration>${outPos - t}</duration></backup>`);
      outPos = t;
    };
    const restaff = (el) => el.replace(/<staff>\s*\d+\s*<\/staff>/g, '<staff>1</staff>');
    let m;
    while ((m = tok.exec(body))) {
      const el = m[0], name = m[1] || m[2];
      if (name === 'backup') { pos -= num(el, 'duration'); continue; }
      if (name === 'forward') { pos += num(el, 'duration'); continue; }
      if (name === 'note') {
        const grace = /<grace\b/.test(el), chord = /<chord\s*\/>/.test(el);
        const dur = grace ? 0 : num(el, 'duration');
        const start = chord ? lastStart : pos;
        const mine = (staffOf(el) || 1) === keep;
        if (!chord) { lastStart = pos; pos += dur; }
        if (!mine) { if (!chord) headKept = false; continue; }
        if (chord && headKept) { out.push(restaff(el)); continue; }
        moveTo(start);
        out.push(restaff(el.replace(/<chord\s*\/>/, '')));
        outPos = start + dur;
        headKept = true;
        continue;
      }
      if (name === 'attributes') {
        let a = el.replace(/<staves>\s*\d+\s*<\/staves>/, '');
        // clefs, keys, times and staff settings for the other staff go; the kept staff's become staff 1's
        a = a.replace(/<(clef|key|time|staff-details|transpose)\b([^>]*?)\bnumber="(\d+)"([^>]*)>([\s\S]*?)<\/\1>/g, (x, tag, pre, n, post, inner) =>
          +n === keep ? `<${tag}${(pre + post).replace(/\s+$/, '')}>${inner}</${tag}>` : '');
        out.push(a);
        continue;
      }
      const st = staffOf(el);
      if (st && st !== keep) continue; // (a marking under the other staff)
      if (name === 'direction' || name === 'harmony' || name === 'figured-bass') { moveTo(Math.max(0, pos)); out.push(restaff(el)); continue; }
      out.push(el);
    }
    return out.join('');
  }

  // ---------------------------------------------------------------- plain-text tab
  function textTab() {
    const st = S(), song = st.song, g = st.gtr, n = g.tuning.length;
    const ms = st.baseSong.measures && st.baseSong.measures.length ? st.baseSong.measures : null;
    const notes = song.notes.filter((x) => x.str && x.fret != null).map((x) => ({ t: x.start, str: x.str, f: String(x.fret) }))
      .concat((song.muted || []).map((x) => ({ t: x.start, str: x.str, f: 'x' })));
    // the bars: the song's own, else every 2 seconds
    let bars = ms ? ms.map((m) => ({ start: m.start, end: m.end, lenQ: m.lenQ || 4 })) : [];
    if (!bars.length) for (let t = 0; t < song.duration; t += 2) bars.push({ start: t, end: t + 2, lenQ: 4 });
    const letter = (midi) => P.noteName(midi).replace(/-?\d+$/, '').replace('♯', '#').replace('♭', 'b');
    const names = [];
    for (let k = 1; k <= n; k++) names.push(letter(g.tuning[n - k]));
    if (names[0] === names[n - 1]) names[0] = names[0].toLowerCase(); // high e, low E
    const w = Math.max(...names.map((x) => x.length));
    const label = names.map((x) => x.padEnd(w, ' ') + '|');
    // each bar: a slot per sixteenth note, two characters wide
    const drawn = bars.map((b, i) => {
      const slots = Math.max(4, Math.round(b.lenQ * 4));
      const last = i === bars.length - 1;
      const cols = Array.from({ length: slots }, () => new Array(n).fill(null));
      for (const x of notes) {
        if (x.t < b.start - 0.02 || (last ? x.t > b.end + 0.05 : x.t >= b.end - 0.02)) continue;
        let s = Math.round(((x.t - b.start) / Math.max(0.01, b.end - b.start)) * slots);
        s = Math.max(0, Math.min(slots - 1, s));
        while (s < slots - 1 && cols[s][x.str - 1] != null) s++;
        cols[s][x.str - 1] = x.f;
      }
      return Array.from({ length: n }, (_, r) => cols.map((c) => (c[r] == null ? '--' : c[r].padEnd(2, '-'))).join('') + '-|');
    });
    const lines = [];
    const head = [S().baseSong.title || 'Song'];
    const tn = P.Guitar.tuningName(g.tuning);
    head.push('Tuning: ' + (tn === 'Custom' ? P.Guitar.tuningLetters(g.tuning) : tn + ' (' + names.slice().reverse().join(' ') + ')') + (g.capo ? ', capo ' + g.capo : ''));
    if (st.musicKey) head.push('Key: ' + st.musicKey.name.replace('♯', '#').replace('♭', 'b'));
    head.push('Each - is a sixteenth note. x = a muted note.', 'Written out by Karambit', '');
    lines.push(...head);
    // systems of up to about 100 characters
    for (let i = 0; i < drawn.length; ) {
      let j = i, width = 0;
      while (j < drawn.length && (j === i || width + drawn[j][0].length <= 100)) { width += drawn[j][0].length; j++; }
      lines.push(' '.repeat(w + 1) + String(i + 1));
      for (let r = 0; r < n; r++) lines.push(label[r] + drawn.slice(i, j).map((d) => d[r]).join(''));
      lines.push('');
      i = j;
    }
    return lines.join('\r\n');
  }

  // ---------------------------------------------------------------- chord sheet (chords above the words)
  function chordSheet() {
    const st = S(), song = st.song, chords = (song.chordList || []).filter((c) => c.name).sort((a, b) => a.time - b.time);
    const words = (st.baseSong.lyrics || song.lyrics || []).filter((x) => x.text);
    const lines = (st.baseSong.lyricLines || song.lyricLines || []).map((l) => words.slice(l.from, l.to + 1)).filter((l) => l.length);
    const name = (c) => c.name.replace('♯', '#').replace('♭', 'b');
    const out = [st.baseSong.title || 'Song'];
    if (st.gtr && st.gtr.capo) out.push('Capo ' + st.gtr.capo);
    if (st.musicKey) out.push('Key: ' + st.musicKey.name.replace('♯', '#').replace('♭', 'b'));
    out.push('');
    let ci = 0;
    const barsUntil = (t) => { // chords with no words under them: a line of bars
      const row = [];
      while (ci < chords.length && chords[ci].time < t - 0.05) row.push(chords[ci++]);
      for (let k = 0; k < row.length; k += 4) out.push('| ' + row.slice(k, k + 4).map(name).join(' | ') + ' |');
    };
    const section = (c) => { if (c && c.section) out.push('', '[' + c.section + ']'); };
    lines.forEach((ln, li) => {
      barsUntil(ln[0].t);
      const next = lines[li + 1] ? lines[li + 1][0].t : Infinity;
      let text = '', top = '';
      const cols = ln.map((wd) => { const c = text.length; text += wd.text + (wd.joinNext ? '' : ' '); return c; });
      let sec = null;
      while (ci < chords.length && chords[ci].time < next - 0.05) {
        const c = chords[ci++];
        if (c.section && !sec) sec = c;
        let k = ln.findIndex((wd) => wd.t >= c.time - 0.05);
        let col = k < 0 ? text.length : cols[k];
        if (col < top.length + (top ? 1 : 0)) col = top.length + (top ? 1 : 0);
        top = top.padEnd(col, ' ') + name(c);
      }
      section(sec);
      if (top) out.push(top);
      out.push(text.trimEnd());
    });
    barsUntil(Infinity);
    out.push('', 'Written out by Karambit');
    return out.join('\r\n');
  }

  // ---------------------------------------------------------------- the words
  function lyricLines() {
    const b = S().baseSong;
    const syl = (b.lyrics || []).filter((x) => x.text);
    if (!syl.length) return [];
    const lines = b.lyricLines && b.lyricLines.length ? b.lyricLines.map((l) => (b.lyrics || []).slice(l.from, l.to + 1).filter((x) => x.text)) : [syl];
    return lines.filter((l) => l.length).map((l) => ({ t: l[0].t, end: l[l.length - 1].end || l[l.length - 1].t + 1, text: l.map((x) => x.text + (x.joinNext ? '' : ' ')).join('').trim() }));
  }
  function lyricsText() {
    const ls = lyricLines(), out = [S().baseSong.title || 'Song', ''];
    ls.forEach((l, i) => { if (i && l.t - ls[i - 1].end > 4) out.push(''); out.push(l.text); }); // a long gap: a new verse
    return out.join('\r\n');
  }
  function srt() {
    const ls = lyricLines();
    const ts = (t) => {
      const ms = Math.max(0, Math.round(t * 1000));
      const p = (v, k) => String(v).padStart(k, '0');
      return `${p(Math.floor(ms / 3600000), 2)}:${p(Math.floor(ms / 60000) % 60, 2)}:${p(Math.floor(ms / 1000) % 60, 2)},${p(ms % 1000, 3)}`;
    };
    return ls.map((l, i) => {
      const next = ls[i + 1] ? ls[i + 1].t - 0.05 : Infinity;
      const end = Math.max(l.t + 0.5, Math.min(next, l.end + 1));
      return `${i + 1}\r\n${ts(l.t)} --> ${ts(end)}\r\n${l.text}\r\n`;
    }).join('\r\n');
  }

  // ---------------------------------------------------------------- doing an export on either instrument
  // The guitar's files need the song set up for the guitar (and the piano's for the piano): switch for the moment
  async function on(inst, fn) {
    const st = S();
    const prev = st.instrument, t = st.time;
    if (st.playing) P.app.togglePlay();
    if (prev !== inst) {
      P.app.setInstrument(inst);
      if (st.instrument !== inst) throw new Error(inst === 'guitar' ? "this song doesn't fit on the guitar" : "this song couldn't be set up for the piano");
    }
    try { return await fn(); } finally {
      if (prev !== inst) { P.app.setInstrument(prev); P.app.seekTo(t); }
    }
  }
  async function pdf(over) {
    const job = await P.ScorePage.preparePdf(over);
    try {
      if (window.karambitDesktop && window.karambitDesktop.savePdf) {
        const where = await window.karambitDesktop.savePdf(job.name);
        if (where) P.app.showToast('Saved <b>' + esc(where.split(/[\\/]/).pop()) + '</b> to your Downloads folder.', 5000);
      } else window.print(); // (in a browser: its print window, where "Save as PDF" is one of the printers)
    } finally { job.done(); }
  }
  const hasLyrics = () => !!(S().baseSong && (S().baseSong.lyrics || []).some((x) => x.text));
  const bothHands = () => { const b = S().baseSong; return !!(b && !b.chordOnly && b.notes.some((n) => n.hand === 'L') && b.notes.some((n) => n.hand === 'R' || n.hand == null)); };

  const JOBS = {
    async pianoPdf() {
      await on('piano', async () => {
        const b = S().baseSong, one = handLabel();
        if (!one || !bothHands()) return pdf();
        if (!b.xml) throw new Error("this song's sheet music can't be split by hand");
        const xml = keepStaff(b.xml, hands.R ? 1 : 2);
        return pdf({ src: { kind: 'score', bytes: new TextEncoder().encode(xml), tracks: null, key: 'export' }, label: one });
      });
    },
    async pianoMidi() {
      await on('piano', async () => {
        const song = S().song;
        const two = bothHands();
        const groups = two
          ? [['R', 'Right hand'], ['L', 'Left hand']].filter(([h]) => hands[h]).map(([h, name]) => ({ name, program: 0, notes: song.notes.filter((n) => !P.isMelody(n.hand) && (n.hand === 'L') === (h === 'L')) }))
          : [{ name: 'Piano', program: 0, notes: song.notes.filter((n) => !P.isMelody(n.hand)) }];
        // the song's other instruments (a singer's line...), each a track of its own, with both hands
        if (!two || (hands.R && hands.L)) {
          const mels = (S().baseSong.melodies || []).map((m) => ({ name: m.name, program: m.program || 0, notes: song.notes.filter((n) => n.hand === m.id) })).filter((g) => g.notes.length);
          groups.unshift(...mels);
        }
        download(midiFile(song, groups, S().baseSong.lyrics), songName() + (two && handLabel() ? ' (' + handLabel().toLowerCase() + ')' : '') + '.mid', 'audio/midi');
      });
    },
    async pianoXml() {
      await on('piano', async () => {
        const b = S().baseSong;
        if (!b.xml) throw new Error(b.chordOnly ? 'a chord sheet has no sheet music' : 'this song has no sheet music');
        const one = bothHands() && handLabel();
        const xml = one ? keepStaff(b.xml, hands.R ? 1 : 2) : b.xml;
        download(xml, songName() + (one ? ' (' + one.toLowerCase() + ')' : '') + '.musicxml', 'application/vnd.recordare.musicxml+xml');
      });
    },
    async gtrPdf() { await on('guitar', () => pdf()); },
    async gtrGp() {
      await on('guitar', async () => {
        const st = S(), src = P.ScorePage.sourceOf(st);
        if (!src || src.kind !== 'score') throw new Error(st.baseSong.chordOnly ? 'a chord sheet has no tab (try the chord sheet)' : 'this song has no tab to save');
        const at = window.alphaTab, settings = new at.Settings();
        const score = at.importer.ScoreLoader.loadScoreFromBytes(src.bytes, settings);
        if (!score.title) score.title = st.baseSong.title || '';
        if (!score.artist && st.baseSong.info && st.baseSong.info.composer) score.artist = st.baseSong.info.composer;
        const bytes = new at.exporter.Gp7Exporter().export(score, settings);
        download(bytes, songName() + '.gp', 'application/octet-stream');
      });
    },
    async gtrMidi() {
      await on('guitar', async () => {
        const st = S(), b = st.baseSong;
        const part = b.gp && b.gp.parts.find((p) => p.index === b.gp.part);
        download(midiFile(st.song, [{ name: (part && part.name) || 'Guitar', program: part && part.bass ? 33 : 25, notes: st.song.notes }], b.lyrics), songName() + ' (guitar).mid', 'audio/midi');
      });
    },
    async gtrText() {
      await on('guitar', async () => {
        const st = S();
        const chordsView = st.song.chordList && (st.song.chordOnly || st.gtr.view === 'chords');
        if (chordsView) download(chordSheet(), songName() + ' (chords).txt', 'text/plain;charset=utf-8');
        else download(textTab(), songName() + ' (tab).txt', 'text/plain;charset=utf-8');
      });
    },
    async lyrics() { download(lyricsText(), songName() + ' (lyrics).txt', 'text/plain;charset=utf-8'); },
    async srt() { download(srt(), songName() + '.srt', 'text/plain;charset=utf-8'); },
  };

  // ---------------------------------------------------------------- the menu
  function render() {
    const st = S(), b = st.baseSong;
    const two = bothHands();
    $('exHands').hidden = !two;
    for (const btn of $('exHands').querySelectorAll('button')) {
      const on = hands[btn.dataset.h];
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    $('exWords').hidden = !hasLyrics();
    const noXml = !b || !b.xml;
    $('exPianoXml').disabled = noXml;
    $('exPianoXml').title = noXml ? (b && b.chordOnly ? 'A chord sheet has no sheet music' : 'This song has no sheet music') : 'MusicXML: sheet music that MuseScore, Finale, Sibelius and Dorico can open and edit';
    const chordsView = st.song && st.song.chordList && (st.song.chordOnly || (st.instrument === 'guitar' && st.gtr && st.gtr.view === 'chords'));
    $('exGtrText').querySelector('span').textContent = chordsView ? 'Chord sheet' : 'Text tab';
    $('exGtrGp').disabled = !!(b && b.chordOnly);
    const t = S().baseSong && S().baseSong.transpose;
    $('exNote').textContent = t ? 'Saved in ' + P.Transpose.keyName(t.to.fifths, t.to.minor) + ', the key you moved it to.' : '';
  }
  function show() {
    if (!S().song) return;
    open = true;
    render();
    $('exportPop').hidden = false;
    $('exportBtn').classList.add('open');
    $('exportBtn').setAttribute('aria-expanded', 'true');
  }
  function hide() {
    if (!open) return;
    open = false;
    $('exportPop').hidden = true;
    $('exportBtn').classList.remove('open');
    $('exportBtn').setAttribute('aria-expanded', 'false');
  }
  let busy = false;
  async function run(job, btn) {
    if (busy) return;
    busy = true;
    const was = btn.innerHTML;
    btn.classList.add('busy');
    btn.disabled = true;
    try {
      await JOBS[job]();
      hide();
    } catch (err) {
      console.warn(err);
      P.app.showToast("Couldn't export that: " + esc(err.message || String(err)), 6000);
    } finally {
      busy = false;
      btn.classList.remove('busy');
      btn.disabled = false;
      btn.innerHTML = was;
      if (open) render();
    }
  }
  function wire() {
    if (wired || !$('exportBtn')) return;
    wired = true;
    $('exportBtn').onclick = (e) => { e.stopPropagation(); $('exportBtn').blur(); open ? hide() : show(); };
    $('exportPop').addEventListener('click', (e) => {
      const h = e.target.closest('[data-h]');
      if (h) {
        const k = h.dataset.h, other = k === 'R' ? 'L' : 'R';
        hands[k] = !hands[k];
        if (!hands[k] && !hands[other]) hands[other] = true; // (one hand at least)
        render();
        return;
      }
      const b = e.target.closest('[data-job]');
      if (b && !b.disabled) run(b.dataset.job, b);
    });
    document.addEventListener('pointerdown', (e) => {
      if (open && e.target instanceof Element && !e.target.closest('#exportBox, .toast, #toast')) hide();
    }, true);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    // shown when a song is open
    setInterval(() => { const has = !!(P.app && S().song); $('exportBox').hidden = !has; if (!has) hide(); }, 500);
  }

  P.Export = { midiFile, keepStaff, textTab, chordSheet, lyricsText, srt, jobs: JOBS, hands };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
