// Built-in practice pieces (public domain). Written in a tiny text format and turned into MusicXML,
// so they go through the same loader and get a real sheet-music view:
//   "E4" = quarter note, "E4:2" = half note (length in beats), "C4+E4:2" = chord, "r:1" = rest, "|" = bar line
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const DIV = 4; // divisions per quarter note
  const TYPES = { 4: ['whole', 0], 3: ['half', 1], 2: ['half', 0], 1.5: ['quarter', 1], 1: ['quarter', 0], 0.75: ['eighth', 1], 0.5: ['eighth', 0], 0.25: ['16th', 0] };

  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  function noteXml(tok, staff, voice, chord, lyric) {
    const [p, lenStr] = tok.split(':');
    const len = lenStr ? parseFloat(lenStr) : 1;
    const [type, dots] = TYPES[len] || ['quarter', 0];
    const dur = Math.round(len * DIV);
    const tail = `<duration>${dur}</duration><voice>${voice}</voice><type>${type}</type>${'<dot/>'.repeat(dots)}<staff>${staff}</staff>`;
    if (p === 'r') return [`<note><rest/>${tail}</note>`];
    let ly = '';
    if (lyric) {
      const join = lyric.endsWith('-');
      const syl = join ? (lyric.prev ? 'middle' : 'begin') : lyric.prev ? 'end' : 'single';
      ly = `<lyric number="1"><syllabic>${syl}</syllabic><text>${esc(join ? lyric.slice(0, -1) : lyric)}</text></lyric>`;
    }
    return p.split('+').map((n, i) => {
      const m = n.match(/^([A-G])(#|b)?(\d)$/);
      const alter = m[2] === '#' ? '<alter>1</alter>' : m[2] === 'b' ? '<alter>-1</alter>' : '';
      return `<note>${chord || i > 0 ? '<chord/>' : ''}<pitch><step>${m[1]}</step>${alter}<octave>${m[3]}</octave></pitch>${tail}${i === 0 ? ly : ''}</note>`;
    });
  }

  // lyrics: syllables in order, one per (non-rest) note; "Twin-" joins the next syllable
  function staffMeasures(text, staff, voice, lyrics) {
    const sy = lyrics ? lyrics.trim().split(/\s+/) : [];
    let k = 0, prevJoin = false;
    const nextLyric = () => {
      if (k >= sy.length) return null;
      const w = new String(sy[k++]);
      w.prev = prevJoin;
      prevJoin = w.endsWith('-');
      return w;
    };
    return text.trim().split('|').map((bar) => {
      const toks = bar.trim().split(/\s+/).filter(Boolean);
      let beats = 0;
      const xml = [];
      for (const t of toks) {
        xml.push(...noteXml(t, staff, voice, false, t.startsWith('r') ? null : nextLyric()));
        beats += t.includes(':') ? parseFloat(t.split(':')[1]) : 1;
      }
      return { xml: xml.join(''), beats };
    });
  }

  function build(title, bpm, beatsPerBar, rh, lh, composer, lyrics) {
    const R = staffMeasures(rh, 1, 1, lyrics);
    const L = staffMeasures(lh, 2, 5);
    const measures = R.map((r, i) => {
      const l = L[i] || { xml: '', beats: 0 };
      const attrs = i === 0
        ? `<attributes><divisions>${DIV}</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>${beatsPerBar}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>` +
          `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>`
        : '';
      const backup = l.xml ? `<backup><duration>${Math.round(r.beats * DIV)}</duration></backup>${l.xml}` : '';
      return `<measure number="${i + 1}">${attrs}${r.xml}${backup}</measure>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1"><work><work-title>${title}</work-title></work>${composer ? `<identification><creator type="composer">${composer}</creator></identification>` : ''}
<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
<part id="P1">${measures.join('')}</part></score-partwise>`;
  }

  const DEMOS = {
    mary: ['Mary Had a Little Lamb', 92, 4,
      `E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 |
       E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4`,
      `C3:4 | C3:4 | G2:4 | C3:4 |
       C3:4 | C3:4 | G2:4 | C3:4`, 'Traditional'],
    ode: ['Ode to Joy (Beethoven)', 100, 4,
      `E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:0.5 D4:2 |
       E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:0.5 C4:2`,
      `C3:2 E3:2 | G2:2 B2:2 | C3:2 E3:2 | G2:4 |
       C3:2 E3:2 | G2:2 B2:2 | C3:2 E3:2 | G2:2 C3:2`, 'Ludwig van Beethoven'],
    twinkle: ['Twinkle Twinkle Little Star', 96, 4,
      `C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 |
       G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 |
       C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2`,
      `C3:2 E3:2 | F3:2 E3:2 | D3:2 C3:2 | G2:2 C3:2 |
       E3:2 D3:2 | C3:2 G2:2 | E3:2 D3:2 | C3:2 G2:2 |
       C3:2 E3:2 | F3:2 E3:2 | D3:2 C3:2 | G2:2 C3:2`, 'Traditional',
      // words by Jane Taylor (1806)
      `Twin- kle, twin- kle, lit- tle star, how I won- der what you are!
       Up a- bove the world so high, like a dia- mond in the sky.
       Twin- kle, twin- kle, lit- tle star, how I won- der what you are!`],
    scale: ['C major scale, hands together', 80, 4,
      `C4 D4 E4 F4 | G4 A4 B4 C5 | B4 A4 G4 F4 | E4 D4 C4:2`,
      `C3 D3 E3 F3 | G3 A3 B3 C4 | B3 A3 G3 F3 | E3 D3 C3:2`],
    chords: ['Chord warm-up (C, F, G, C)', 70, 4,
      `C4+E4+G4:2 C4+F4+A4:2 | B3+D4+G4:2 C4+E4+G4:2 | C4+E4+G4:2 C4+F4+A4:2 | B3+D4+G4:2 C4+E4+G4:2`,
      `C3:2 F2:2 | G2:2 C3:2 | C3:2 F2:2 | G2:2 C3:2`],
  };

  P.demos = {};
  for (const [key, args] of Object.entries(DEMOS)) {
    P.demos[key] = { title: args[0], load: () => P.parseMusicXML(build(...args)) };
  }
})();
