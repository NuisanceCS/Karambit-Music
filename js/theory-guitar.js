// Music theory for the guitar. In guitar mode the Theory page draws chords as chord boxes and scales on the neck
// (theory.js asks this file), and adds the guitar's own sections: the notes on the neck, scale shapes, chord shapes up
// the neck, reading tab, and a "find the note" drill. Everything follows the tuning from Guitar setup; diagrams are
// drawn without the capo (the notes are the notes you hear).
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const T = P.Theory, L = T.lib;
  const { esc } = L;
  const $ = (id) => document.getElementById(id);
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('keyfall.' + k) || 'null'); localStorage.setItem('keyfall.' + k, JSON.stringify(v)); } catch (e) { return null; } };

  const S = () => P.app && P.app.state;
  const on = () => { const st = S(); return !!(st && st.instrument === 'guitar'); };
  const STD = () => P.Guitar.TUNINGS[0].notes;
  const tuning = () => { const st = S(); return (st && st.gtr && st.gtr.tuning) || STD(); };
  const isStd = () => P.Guitar.sameTuning(tuning(), STD());

  const C_ROOT = '#2f7fe8', C_ON = '#8ab8ff', C_BLUE = '#ffb36b', C_GOOD = '#3ddc84', C_BAD = '#ff6b6b';
  const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  const KEY_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']; // the usual name of each key
  const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MINOR_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
  const chip = (attr, v, cur, label, title = '') => `<button data-${attr}="${v}" class="${String(v) === String(cur) ? 'on' : ''}"${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
  const keyChips = (attr, cur) => `<div class="th-chips">${KEY_NAMES.map((n, pc) => chip(attr, pc, cur, n)).join('')}</div>`;

  // A string's name: its open note ("A"), with "low"/"high" when two strings share a letter (low E, high E)
  function stringName(s, tun = tuning()) {
    const flats = tun.filter((m) => [1, 3, 6, 8, 10].includes(m % 12)).length >= 3;
    const nm = (flats ? FLAT : SHARP)[tun[s] % 12];
    const same = tun.map((m, i) => i).filter((i) => tun[i] % 12 === tun[s] % 12);
    if (same.length < 2) return nm;
    return (s === same[0] ? 'low ' : s === same[same.length - 1] ? 'high ' : '') + nm;
  }
  const stringOrd = (s, tun = tuning()) => ORD[tun.length - s] || (tun.length - s) + 'th'; // 1st = the highest string

  // ---------------------------------------------------------------- drawing: the neck, sideways
  // Like tab: the highest string on top. o: { f0, f1, dots: [{ s (0 = lowest string), f, cls, label, midi }],
  // hl: string to light up, pick: string whose frets can be clicked (data-ffret), compact }
  function neckSvg(o) {
    const tun = o.tun || tuning(), N = tun.length;
    const compact = !!o.compact;
    const first = Math.max(o.f0, 1), nF = o.f1 - first + 1;
    const cw = compact ? 27 : 40, sp = compact ? 13 : 19, top = compact ? 9 : 12, left = compact ? 16 : 24;
    const ow = o.f0 === 0 ? (compact ? 20 : 28) : 6;
    const x0 = left + ow, W = x0 + nF * cw + 6, yLow = top + sp * (N - 1), H = yLow + (compact ? 22 : 28);
    const yS = (s) => top + (N - 1 - s) * sp;
    const xF = (f) => (f === 0 ? left + ow / 2 - 1 : x0 + (f - first + 0.5) * cw);
    let h = `<svg class="tg-neck${compact ? ' compact' : ''}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Guitar neck">`;
    h += `<rect x="${x0}" y="${top - sp / 2}" width="${nF * cw}" height="${sp * N}" rx="3" class="wood"/>`;
    if (o.hl != null) h += `<rect x="${left - 2}" y="${yS(o.hl) - sp / 2 + 1}" width="${W - left - 2}" height="${sp - 2}" rx="${(sp - 2) / 2}" class="hl"/>`;
    for (let f = first; f <= o.f1; f++) {
      const cx = xF(f), mid = (top + yLow) / 2;
      if ([3, 5, 7, 9, 15, 17, 19, 21].includes(f)) h += `<circle cx="${cx}" cy="${mid}" r="${compact ? 2.4 : 3.4}" class="inlay"/>`;
      if (f === 12 || f === 24) h += `<circle cx="${cx}" cy="${top + sp * (N - 1) * 0.25}" r="${compact ? 2.4 : 3.4}" class="inlay"/><circle cx="${cx}" cy="${top + sp * (N - 1) * 0.75}" r="${compact ? 2.4 : 3.4}" class="inlay"/>`;
    }
    for (let k = 0; k <= nF; k++) {
      const x = x0 + k * cw;
      h += k === 0 && first === 1 ? `<rect x="${x - 3}" y="${top - sp / 2}" width="4" height="${sp * N}" class="nut"/>` : `<line x1="${x}" x2="${x}" y1="${top - sp / 2}" y2="${top - sp / 2 + sp * N}" class="fret"/>`;
    }
    for (let s = 0; s < N; s++) {
      const y = yS(s);
      h += `<line x1="${left + 2}" x2="${W - 4}" y1="${y}" y2="${y}" class="str" style="stroke-width:${(compact ? 0.6 : 0.8) + 0.28 * (N - 1 - s)}"/>`;
      h += `<text x="${left / 2}" y="${y + 3.5}" class="sname">${esc(stringName(s, tun).replace(/^(low|high) /, ''))}</text>`;
    }
    for (let f = first; f <= o.f1; f++) {
      if (compact && f !== first && f % 2 && ![3, 5, 7, 9, 15].includes(f)) continue;
      h += `<text x="${xF(f)}" y="${yLow + (compact ? 17 : 21)}" class="fnum${[3, 5, 7, 9, 12, 15, 17].includes(f) ? ' mark' : ''}">${f}</text>`;
    }
    if (o.pick != null) {
      for (let f = o.f0; f <= o.f1; f++) h += `<circle cx="${xF(f)}" cy="${yS(o.pick)}" r="${compact ? 6 : 9}" class="spot" data-ffret="${f}"/>`;
    }
    const r = compact ? 5.6 : 8.4;
    for (const d of o.dots || []) {
      if (d.f < o.f0 || d.f > o.f1) continue;
      const fill = d.cls === 'root' ? C_ROOT : d.cls === 'blue' ? C_BLUE : d.cls === 'good' ? C_GOOD : d.cls === 'bad' ? C_BAD : d.cls === 'ghost' ? 'none' : C_ON;
      h += `<g class="tg-dot ${d.cls || ''}"${d.midi != null ? ` data-fnote="${d.midi}"` : ''}><circle cx="${xF(d.f)}" cy="${yS(d.s)}" r="${r}" fill="${fill}"/>`;
      if (d.label != null && !compact) h += `<text x="${xF(d.f)}" y="${yS(d.s) + 3.4}" class="dl">${esc(d.label)}</text>`;
      h += '</g>';
    }
    return h + '</svg>';
  }

  // ---------------------------------------------------------------- drawing: a chord box (strings up and down, low E on the left)
  function boxSvg(shape, tun, rootPc) {
    const N = tun.length, fr = shape.frets;
    const fretted = fr.filter((f) => f > 0);
    const maxF = fretted.length ? Math.max(...fretted) : 0, minF = fretted.length ? Math.min(...fretted) : 1;
    const first = maxF <= 4 ? 1 : minF;
    const rows = Math.max(4, maxF - first + 1);
    const sx = 12, fy = 15, x0 = 10, y0 = 17;
    const W = x0 + sx * (N - 1) + 24, H = y0 + fy * rows + 5;
    let h = `<svg class="tg-box" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`;
    for (let r = 0; r <= rows; r++) {
      const y = y0 + r * fy;
      h += r === 0 && first === 1 ? `<rect x="${x0 - 1}" y="${y - 2.5}" width="${sx * (N - 1) + 2}" height="3.5" class="nut"/>` : `<line x1="${x0}" x2="${x0 + sx * (N - 1)}" y1="${y}" y2="${y}" class="fret"/>`;
    }
    for (let i = 0; i < N; i++) h += `<line x1="${x0 + i * sx}" x2="${x0 + i * sx}" y1="${y0}" y2="${y0 + rows * fy}" class="str"/>`;
    if (first > 1) h += `<text x="${x0 + sx * (N - 1) + 5}" y="${y0 + fy * 0.5 + 4}" class="basefr">${first}fr</text>`;
    // a barre across the strings it covers
    const b = shape.barre;
    if (b) {
      const at = fr.map((f, i) => (f === b.fret ? i : -1)).filter((i) => i >= 0);
      const from = b.from != null ? b.from : at[0], to = b.to != null ? b.to : at[at.length - 1];
      if (to > from) h += `<rect x="${x0 + from * sx - 5}" y="${y0 + (b.fret - first + 0.5) * fy - 5}" width="${(to - from) * sx + 10}" height="10" rx="5" fill="${C_ON}"/>`;
    }
    fr.forEach((f, i) => {
      const x = x0 + i * sx;
      if (f < 0) h += `<text x="${x}" y="${y0 - 6}" class="mute">×</text>`;
      else if (f === 0) h += `<circle cx="${x}" cy="${y0 - 9}" r="3.6" class="${(tun[i] % 12) === rootPc ? 'open root' : 'open'}"/>`;
      else h += `<circle cx="${x}" cy="${y0 + (f - first + 0.5) * fy}" r="4.9" fill="${(tun[i] + f) % 12 === rootPc ? C_ROOT : C_ON}"/>`;
    });
    return h + '</svg>';
  }

  // The easiest way to play a chord (its notes as pitch classes) in the current tuning, without a capo
  function chordShape(rootPc, pcs, sym, label) {
    const tun = tuning();
    const uniq = [...new Set(pcs.map((p) => ((p % 12) + 12) % 12))];
    const ch = { name: 'theory:' + label + ':' + uniq.join('.'), rootPc, sym: sym || '', pcs: uniq, bassPc: rootPc };
    const shape = P.Guitar.shapeFor(ch, tun, 0);
    if (!shape) return null;
    return { shape, svg: boxSvg(shape, tun, rootPc), midis: shape.frets.map((f, i) => (f >= 0 ? tun[i] + f : null)).filter((m) => m != null) };
  }

  // Theory's chord cards, as chord boxes (a chord too big for six strings shows where its notes are instead)
  function chordCard(c, extra = '') {
    const v = chordShape(c.root % 12, c.midis, c.sym, c.symbol);
    const midis = v ? v.midis : c.midis;
    return `<button class="th-card tg-card" ${L.data(midis)} title="Play ${esc(c.symbol)}">
      ${extra}<span class="th-sym">${esc(c.symbol)}</span>
      <span class="th-notes">${c.names.map(esc).join(' ')}</span>
      ${v ? v.svg : `<span class="th-dim th-small">Too many notes for one easy shape</span>${neckFor(c.midis, c.root)}`}
    </button>`;
  }
  // This song's chord cards
  function songCard(u) {
    const sym = String(u.id).split(':')[1] || '';
    const v = chordShape(u.rootPc, u.midis, sym, u.symbol);
    const also = [...u.also].slice(0, 3);
    return `<button class="th-card tg-card" ${L.data(v ? v.midis : u.midis)} title="Play ${esc(u.symbol)} (${esc(u.full)})">
      <span class="th-num">${esc(u.numeral || '')}</span><span class="th-sym">${esc(u.symbol)}</span>
      <span class="th-notes">${u.count}× in the song${!u.inKey ? ' · <span class="th-out">outside the key</span>' : ''}</span>
      ${v ? v.svg : neckFor(u.midis, u.midis[0])}
      ${also.length ? `<span class="th-dim th-small">also as ${esc(also.join(', '))}${u.also.size > 3 ? '…' : ''}</span>` : ''}
    </button>`;
  }

  // Some notes (a scale, an interval) placed where they're easiest to play, on a short piece of the neck
  function neckFor(midis, root) {
    const tun = tuning();
    const placed = P.Guitar.fingerNotes(midis.map((m, i) => ({ midi: m, start: i * 0.5, dur: 0.4, vel: 80 })), tun, 0, 15);
    if (!placed.length) return '';
    const N = tun.length;
    const dots = placed.map((n) => ({ s: N - n.str, f: n.fret, midi: n.midi, cls: (n.midi % 12) === (((root % 12) + 12) % 12) ? 'root' : '' }));
    const fs = dots.map((d) => d.f);
    const f0 = Math.min(...fs) <= 3 ? 0 : Math.min(...fs) - 1;
    return neckSvg({ f0, f1: Math.max(Math.max(...fs) + 1, f0 + 5), dots, compact: true });
  }

  // ================================================================ Notes on the neck
  const NN = Object.assign({ show: 'all', flats: false }, store('gneck') || {});
  function renderNeck() {
    const tun = tuning(), N = tun.length, names = NN.flats ? FLAT : SHARP;
    const one = /^\d+$/.test(String(NN.show)) ? +NN.show : null;
    const dots = [];
    for (let s = 0; s < N; s++) {
      for (let f = 0; f <= 15; f++) {
        const m = tun[s] + f, pc = m % 12;
        const black = [1, 3, 6, 8, 10].includes(pc);
        if (one != null ? pc !== one : NN.show === 'natural' && black) continue;
        dots.push({ s, f, midi: m, label: names[pc], cls: one != null ? 'root' : black ? 'ghost' : '' });
      }
    }
    const pairs = [];
    for (let i = 0; i + 1 < N; i++) pairs.push(`fret <b>${tun[i + 1] - tun[i]}</b> on the ${esc(stringName(i))} string is the open ${esc(stringName(i + 1))}`);
    const oct = [];
    for (let i = 0; i + 2 < N; i++) { const d = 12 - (tun[i + 2] - tun[i]); if (d >= 0) oct.push(`${esc(stringName(i))} → ${esc(stringName(i + 2))}: ${d} fret${d === 1 ? '' : 's'} up`); }
    const flatsChip = `<div class="th-seg">${chip('nnflats', 0, NN.flats ? 1 : 0, '♯ names')}${chip('nnflats', 1, NN.flats ? 1 : 0, '♭ names')}</div>`;
    return `<div class="th-explain th-narrow"><h3>Notes on the neck</h3>
        <p>Every fret raises the note by a <b>half step</b>. The strings, from the thickest: <b>${esc(P.Guitar.tuningLetters(tun))}</b>${isStd() ? '' : ` (${esc(P.Guitar.tuningName(tun))})`}. Click any spot to hear it.</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Show</span><div class="th-seg">${chip('nnshow', 'all', NN.show, 'All notes')}${chip('nnshow', 'natural', NN.show, 'Natural notes', 'Just the notes without sharps or flats: C D E F G A B')}</div>
        ${flatsChip}</div>
      <div class="th-bar"><span class="th-dim th-lbl">Find every</span>${keyChips('nnshow', NN.show)}</div>
      <div class="tg-wide">${neckSvg({ f0: 0, f1: 15, dots })}</div>
      <h4 class="th-h">How the notes are laid out</h4>
      <ul class="th-list">
        <li><b>Natural notes</b> (C D E F G A B) are two frets apart, except <b>E–F</b> and <b>B–C</b>, which are next to each other. Know your open strings and you can count up to any note.</li>
        <li><b>Fret 12</b> is the open string an octave higher (it's marked with two dots). Everything from there up repeats the neck from the nut.</li>
        <li><b>The next string up</b> starts on a note you've already got: ${pairs.join('; ')}. That's how you tune by ear, and how to find the same note on two strings.</li>
        <li><b>Octave shapes</b>: the same note an octave up is two strings higher and a few frets up: ${oct.join('; ')}. Learn the notes on the two lowest strings and these shapes find the rest.</li>
        <li><b>Landmarks</b>: the dots at frets 3, 5, 7, 9 and 12 are there to help. On the ${esc(stringName(0))} string, fret 5 is ${esc(names[(tun[0] + 5) % 12])}, 7 is ${esc(names[(tun[0] + 7) % 12])} and 12 is ${esc(names[tun[0] % 12])} again.</li>
      </ul>
      <p class="th-dim">Test yourself in <a href="#" data-go="gfind">Find the note</a>: it asks for a note on a string, and you play it.</p>`;
  }
  T.addTab('gneck', {
    render: renderNeck,
    click(e, t) {
      const d = e.target.closest('[data-fnote]');
      if (d) { L.playChord([+d.dataset.fnote]); return true; }
      if (!t) return false;
      if (t.dataset.nnshow != null) { NN.show = /^\d+$/.test(t.dataset.nnshow) ? +t.dataset.nnshow : t.dataset.nnshow; store('gneck', NN); T.render(); return true; }
      if (t.dataset.nnflats != null) { NN.flats = t.dataset.nnflats === '1'; store('gneck', NN); T.render(); return true; }
      return false;
    },
  });

  // ================================================================ Scale shapes
  const SCALES = {
    minpent: { name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10], degs: [1, 3, 4, 5, 7], labels: ['1', '♭3', '4', '5', '♭7'], minor: true, per: 2,
      about: 'Five notes, and the sound of rock, blues and most guitar solos. Learn the first box and you can already play lead.' },
    majpent: { name: 'Major pentatonic', steps: [0, 2, 4, 7, 9], degs: [1, 2, 3, 5, 6], labels: ['1', '2', '3', '5', '6'], per: 2,
      about: 'Bright and sweet: country, folk and happy pop solos. It uses the same shapes as the minor pentatonic three frets lower.' },
    blues: { name: 'Blues', steps: [0, 3, 5, 7, 10], degs: [1, 3, 4, 5, 7], labels: ['1', '♭3', '4', '5', '♭7'], minor: true, per: 2, blue: { semi: 6, deg: 5, label: '♭5' },
      about: 'The minor pentatonic plus one "blue note" (orange): the flat 5th. Slide or bend into it rather than sitting on it.' },
    major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11], degs: [1, 2, 3, 4, 5, 6, 7], labels: ['1', '2', '3', '4', '5', '6', '7'], per: 3,
      about: 'Do re mi: the scale most melodies are built from. Shown here three notes on each string, so each position covers two octaves.' },
    minor: { name: 'Natural minor', steps: [0, 2, 3, 5, 7, 8, 10], degs: [1, 2, 3, 4, 5, 6, 7], labels: ['1', '2', '♭3', '4', '5', '♭6', '♭7'], minor: true, per: 3,
      about: 'The sad sister of the major scale (Aeolian). The minor pentatonic is this scale with two notes left out.' },
  };
  const GS = Object.assign({ scale: 'minpent', pc: 9, labels: 'names' }, store('gscales') || {});
  function pickScale(id, pc) {
    if (SCALES[id]) GS.scale = id;
    if (pc >= 0 && pc < 12) GS.pc = pc;
    store('gscales', GS);
  }

  // The scale's positions up the neck: one starting on each of its notes on the lowest string, a fixed number of
  // notes on every string (2 for the pentatonics, the classic box shapes; 3 for the seven-note scales)
  function positions(sc, pc) {
    const tun = tuning(), N = tun.length;
    const pcs = sc.steps.map((s) => (pc + s) % 12);
    const out = [];
    for (let f0 = 0; f0 < 12; f0++) {
      if (!pcs.includes((tun[0] + f0) % 12)) continue;
      const seq = [];
      for (let m = tun[0] + f0; seq.length < sc.per * N; m++) if (pcs.includes(m % 12)) seq.push(m);
      const dots = [];
      let k = 0, ok = true;
      for (let s = 0; s < N; s++) {
        for (let j = 0; j < sc.per; j++, k++) {
          const f = seq[k] - tun[s];
          if (f < 0 || f > 22) ok = false;
          dots.push({ s, f, midi: seq[k] });
        }
      }
      if (!ok) continue;
      out.push(dots);
    }
    return out;
  }
  function scaleNames(sc, pc) {
    const root = L.note((sc.minor ? MINOR_KEYS : MAJOR_KEYS)[pc]);
    const names = new Map(sc.steps.map((s, i) => [(pc + s) % 12, L.nameOf(L.above(root, s, sc.degs[i]))]));
    const steps = new Map(sc.steps.map((s, i) => [(pc + s) % 12, sc.labels[i]]));
    if (sc.blue) { names.set((pc + sc.blue.semi) % 12, L.nameOf(L.above(root, sc.blue.semi, sc.blue.deg))); steps.set((pc + sc.blue.semi) % 12, sc.blue.label); }
    return { root, names, steps };
  }

  function renderScaleShapes() {
    const sc = SCALES[GS.scale] || SCALES.minpent, pc = GS.pc, tun = tuning(), N = tun.length;
    const { root, names, steps } = scaleNames(sc, pc);
    const lab = (m) => (GS.labels === 'steps' ? steps : names).get(m % 12);
    const cls = (m) => (m % 12 === pc ? 'root' : sc.blue && m % 12 === (pc + sc.blue.semi) % 12 ? 'blue' : '');
    const all = new Set(sc.steps.map((s) => (pc + s) % 12));
    if (sc.blue) all.add((pc + sc.blue.semi) % 12);
    const whole = [];
    for (let s = 0; s < N; s++) for (let f = 0; f <= 15; f++) { const m = tun[s] + f; if (all.has(m % 12)) whole.push({ s, f, midi: m, cls: cls(m), label: lab(m) }); }
    const pos = positions(sc, pc);
    // numbered the usual way: position 1 starts on the root, then on up the neck (shown low to high)
    const rootAt = Math.max(0, pos.findIndex((p) => p[0].midi % 12 === pc));
    const cards = pos.map((dots, k) => {
      if (sc.blue) {
        // the blue notes that fall inside this box
        const lo = Math.min(...dots.map((d) => d.f)), hi = Math.max(...dots.map((d) => d.f));
        for (let s = 0; s < N; s++) for (let f = lo; f <= hi; f++) if ((tun[s] + f) % 12 === (pc + sc.blue.semi) % 12) dots.push({ s, f, midi: tun[s] + f, blue: true });
      }
      const fs = dots.map((d) => d.f), lo = Math.min(...fs), hi = Math.max(...fs);
      const f0 = lo <= 2 ? 0 : lo - 1, f1 = Math.max(hi + 1, f0 + 5);
      const up = dots.filter((d) => !d.blue).map((d) => d.midi).sort((a, b) => a - b);
      const seq = up.concat(up.slice(0, -1).reverse());
      return `<div class="tg-pos"><div class="tg-pos-head"><b>Position ${((k - rootAt + pos.length) % pos.length) + 1}</b><span class="th-dim">frets ${lo}–${hi}</span>
          <button class="th-mini" ${L.data(seq)} data-scale="1" title="Play this position up and down">▶</button></div>
        ${neckSvg({ f0, f1, compact: true, dots: dots.map((d) => ({ ...d, cls: cls(d.midi) })) })}</div>`;
    }).join('');
    const minorPartner = sc === SCALES.majpent ? `${KEY_NAMES[(pc + 9) % 12]} minor pentatonic` : sc.minor && GS.scale !== 'minor' ? `${KEY_NAMES[(pc + 3) % 12]} major pentatonic` : '';
    return `<div class="th-explain th-narrow"><h3>Scale shapes</h3>
        <p>Guitarists learn scales as <b>shapes</b>: patterns under the hand that work in any key. Move a shape up or down the neck and the same pattern plays the scale in another key. The <b style="color:${C_ROOT}">dark blue</b> dots are the home note (${esc(L.nameOf(root))}): start and end there.</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Scale</span><div class="th-chips">${Object.entries(SCALES).map(([id, s]) => chip('gscale', id, GS.scale, esc(s.name))).join('')}</div></div>
      <div class="th-bar"><span class="th-dim th-lbl">Key</span>${keyChips('gpc', pc)}
        <div class="th-seg">${chip('glabels', 'names', GS.labels, 'Note names')}${chip('glabels', 'steps', GS.labels, 'Scale steps', 'Each note by its step in the scale: 1 is home')}</div></div>
      <div class="th-scale">
        <div class="th-scale-head"><div><h3>${esc(L.nameOf(root))} ${esc(sc.name.toLowerCase())}</h3>
          <div class="th-dim">${esc(sc.about)}</div></div></div>
        <div class="tg-wide">${neckSvg({ f0: 0, f1: 15, dots: whole })}</div>
        <p class="th-dim th-steps">Steps: <span class="th-formula">${esc(sc.labels.join(' ') + (sc.blue ? ' + ' + sc.blue.label : ''))}</span>${minorPartner ? ` · Same notes as ${esc(minorPartner)}` : ''}. Click a dot to hear it.</p>
      </div>
      <h4 class="th-h">The ${pos.length} positions</h4>
      <p class="th-dim">The whole neck above, cut into shapes you can play without moving your hand much. ${sc.per === 2 ? 'Two notes on every string. Each box shares its edge with the next, so you can slide from one into the other.' : 'Three notes on every string: a wide stretch at first, but it covers two octaves in one go.'} Press ▶ to hear one up and down.</p>
      <div class="tg-positions">${cards}</div>
      <h4 class="th-h">Using it</h4>
      <ul class="th-list">
        <li>Start with <b>position 1</b> (it starts on the root, on the ${esc(stringName(0))} string) until you can play it up and down without looking, then learn the one next to it.</li>
        <li>Say or think the step numbers as you play. Ending a phrase on <b>1</b> sounds finished; ending on another note leaves it hanging.</li>
        <li>For any song, find its key in <a href="#" data-go="song">This song</a>, pick that key here, and improvise over it.</li>
      </ul>`;
  }
  T.addTab('gscales', {
    render: renderScaleShapes,
    click(e, t) {
      const d = e.target.closest('[data-fnote]');
      if (d) { L.playChord([+d.dataset.fnote]); return true; }
      if (!t) return false;
      if (t.dataset.gscale) { GS.scale = t.dataset.gscale; store('gscales', GS); T.render(); return true; }
      if (t.dataset.gpc != null && !t.dataset.go) { GS.pc = +t.dataset.gpc; store('gscales', GS); T.render(); return true; }
      if (t.dataset.glabels) { GS.labels = t.dataset.glabels; store('gscales', GS); T.render(); return true; }
      return false;
    },
  });

  // ================================================================ Chord shapes up the neck
  const QUALS = {
    maj: { name: 'Major', sym: '', ivs: [0, 4, 7] },
    min: { name: 'Minor', sym: 'm', ivs: [0, 3, 7] },
    dom7: { name: '7', sym: '7', ivs: [0, 4, 7, 10] },
    min7: { name: 'Minor 7', sym: 'm7', ivs: [0, 3, 7, 10] },
    maj7: { name: 'Major 7', sym: 'maj7', ivs: [0, 4, 7, 11] },
  };
  // the open chords everyone learns first, as moveable shapes (standard tuning, lowest string first; -1 = not played)
  const CAGED = {
    maj: { C: 'x32010', A: 'x02220', G: '320003', E: '022100', D: 'xx0232' },
    min: { Am: 'x02210', Em: '022000', Dm: 'xx0231', Cm: 'x3101x', Gm: '310033' },
    dom7: { C7: 'x32310', A7: 'x02020', G7: '320001', E7: '020100', D7: 'xx0212' },
    min7: { Am7: 'x02010', Em7: '020000', Dm7: 'xx0211' },
    maj7: { Cmaj7: 'x32000', Amaj7: 'x02120', Gmaj7: '320002', Emaj7: '021100', Dmaj7: 'xx0222' },
  };
  const GSH = Object.assign({ pc: 0, q: 'maj' }, store('gshapes') || {});

  // Where a chord can be played at each place on the neck: the best full shape with its lowest fret at each fret
  // (and one with open strings at the nut). Root in the bass, every note of the chord, at most four fingers.
  function shapesUpNeck(rootPc, ivs) {
    const tun = tuning(), N = tun.length;
    const pcs = new Set(ivs.map((i) => (rootPc + i) % 12));
    const fifth = (rootPc + 7) % 12;
    const need = [...pcs].filter((p) => !(pcs.size >= 4 && p === fifth));
    const out = [];
    for (let pos = 0; pos <= 12; pos++) {
      const lo = pos === 0 ? 1 : pos, hi = pos === 0 ? 4 : pos + 3;
      const choices = tun.map((open) => {
        const c = [-1];
        if (pos === 0 && pcs.has(open % 12)) c.push(0);
        for (let f = lo; f <= hi; f++) if (pcs.has((open + f) % 12)) c.push(f);
        return c;
      });
      let best = null;
      const pick = new Array(N);
      (function dfs(i) {
        if (i === N) { judge(); return; }
        for (const f of choices[i]) { pick[i] = f; dfs(i + 1); }
      })(0);
      function judge() {
        const played = [];
        for (let i = 0; i < N; i++) if (pick[i] >= 0) played.push(i);
        if (played.length < Math.max(3, need.length)) return;
        if ((tun[played[0]] + pick[played[0]]) % 12 !== rootPc) return;
        const have = new Set(played.map((i) => (tun[i] + pick[i]) % 12));
        if (!need.every((p) => have.has(p))) return;
        const fretted = played.filter((i) => pick[i] > 0).map((i) => pick[i]);
        if (pos > 0 && (!fretted.length || Math.min(...fretted) !== pos)) return; // each shape at its own place
        const fmin = fretted.length ? Math.min(...fretted) : 0;
        let fingers = fretted.length, barre = null;
        if (fretted.length > 4) {
          const at = played.filter((i) => pick[i] === fmin);
          if (played.some((i) => i > at[0] && i < at[at.length - 1] && pick[i] === 0)) return;
          barre = { fret: fmin, from: at[0], to: at[at.length - 1] };
          fingers = 1 + fretted.filter((f) => f > fmin).length;
        }
        if (fingers > 4) return;
        let inner = 0;
        for (let i = played[0]; i <= played[played.length - 1]; i++) if (pick[i] < 0) inner++;
        if (inner > 1) return;
        const span = fretted.length ? Math.max(...fretted) - fmin : 0;
        const score = -6 * played.length + 2 * span + 9 * inner + (barre ? 2 : 0) + 3 * (N - 1 - played[played.length - 1]);
        if (!best || score < best.score) best = { score, frets: pick.slice(), barre };
      }
      if (best) out.push({ pos, frets: best.frets, barre: best.barre });
    }
    // the same shape found twice (at the nut and 12 frets up) only once
    const seen = new Set();
    return out.filter((s) => { const k = s.frets.join(','); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  // Which of the open chord shapes this is, moved up the neck (standard tuning only)
  function cagedName(frets, q) {
    if (!isStd()) return '';
    for (const [nm, tpl] of Object.entries(CAGED[q] || {})) {
      const t = [...tpl].map((x) => (x === 'x' ? -1 : +x));
      const sb = frets.findIndex((f) => f >= 0), tb = t.findIndex((f) => f >= 0);
      if (sb !== tb) continue;
      const k = frets[sb] - t[tb];
      let n = 0, ok = true;
      frets.forEach((f, i) => { if (f < 0) return; if (t[i] < 0 || f !== t[i] + k) ok = false; else n++; });
      if (ok && n >= 3) return nm.replace(/(m7|maj7|m|7)$/, '') + ' shape';
    }
    return '';
  }
  // Three-note chords on the three highest strings, all the way up the neck
  function topTriads(rootPc, ivs) {
    const tun = tuning(), N = tun.length;
    const pcs = ivs.map((i) => (rootPc + i) % 12);
    const out = [];
    const strs = [N - 3, N - 2, N - 1];
    for (let a = 0; a <= 15; a++) for (let b = 0; b <= 15; b++) for (let c = 0; c <= 15; c++) {
      const fr = [a, b, c];
      const got = fr.map((f, k) => (tun[strs[k]] + f) % 12);
      if (new Set(got).size !== 3 || !pcs.every((p) => got.includes(p))) continue;
      const fretted = fr.filter((f) => f > 0);
      const hiF = Math.max(...fr), loF = Math.min(...fr);
      if (fretted.length < 3 ? hiF > 4 : hiF - loF > 3) continue; // within one hand position (open strings only near the nut)
      const full = tun.map(() => -1);
      strs.forEach((s, k) => { full[s] = fr[k]; });
      const bass = got[0];
      const inv = bass === pcs[0] ? 'Root position' : bass === pcs[1] ? '1st inversion' : '2nd inversion';
      out.push({ frets: full, lo: loF, span: hiF - loF, inv, top: got[2] });
    }
    // one per place: the lowest fret first, and only the closest-together shape at each spot
    out.sort((x, y) => x.lo - y.lo || x.span - y.span);
    const keep = [];
    for (const t of out) if (!keep.some((k) => k.inv === t.inv && Math.abs(k.lo - t.lo) < 5)) keep.push(t);
    return keep.slice(0, 6);
  }

  function renderShapes() {
    const q = QUALS[GSH.q] || QUALS.maj, pc = GSH.pc, tun = tuning(), N = tun.length;
    const rootName = (q.sym.startsWith('m') && q.sym !== 'maj7' ? MINOR_KEYS : MAJOR_KEYS)[pc].replace('#', '♯').replace(/b$/, '♭');
    const label = rootName + q.sym;
    let list = shapesUpNeck(pc, q.ivs);
    if (isStd()) {
      // in standard tuning, the open-chord shapes moved up the neck (the fullest of each where there are two)
      const named = [];
      for (const s of list) {
        s.cg = cagedName(s.frets, GSH.q);
        if (!s.cg) continue;
        const n = s.frets.filter((f) => f >= 0).length;
        const twin = named.find((x) => x.cg === s.cg && Math.abs(x.pos - s.pos) < 4);
        if (!twin) named.push(s);
        else if (n > twin.frets.filter((f) => f >= 0).length) named[named.indexOf(twin)] = s;
      }
      if (named.length >= 3) list = named;
    }
    const cards = list.map((s) => {
      const midis = s.frets.map((f, i) => (f >= 0 ? tun[i] + f : null)).filter((m) => m != null);
      const cg = s.cg != null ? s.cg : cagedName(s.frets, GSH.q);
      const bs = s.frets.findIndex((f) => f >= 0);
      return `<button class="th-card tg-card" ${L.data(midis)} title="Play this ${esc(label)}">
        <span class="th-sym">${s.pos === 0 ? 'At the nut' : `Fret ${s.pos}`}</span>
        <span class="th-notes">${cg ? `<b>${esc(cg)}</b> · ` : ''}root on the ${esc(stringOrd(bs))} string</span>
        ${boxSvg({ frets: s.frets, barre: s.barre }, tun, pc)}</button>`;
    }).join('');
    const where = [0, 1].map((s) => {
      const frets = [];
      for (let f = 0; f <= 12; f++) if ((tun[s] + f) % 12 === pc) frets.push(f);
      return `on the ${esc(stringName(s))} string (${stringOrd(s)}) at fret ${frets.join(' and ')}`;
    }).join(', ');
    const triads = q.ivs.length === 3 ? topTriads(pc, q.ivs) : [];
    const triadCards = triads.map((t) => {
      const midis = t.frets.map((f, i) => (f >= 0 ? tun[i] + f : null)).filter((m) => m != null);
      return `<button class="th-card tg-card" ${L.data(midis)} title="Play"><span class="th-sym">${esc(t.inv)}</span>
        <span class="th-notes">${esc(SHARP[t.top])} on top</span>${boxSvg({ frets: t.frets }, tun, pc)}</button>`;
    }).join('');
    return `<div class="th-explain th-narrow"><h3>Chord shapes up the neck</h3>
        <p>Every chord can be played in several places. The open chords you learn first are <b>shapes</b>: put a barre (your first finger flat across the strings) where the nut was, and the same shape slides up the neck to make a different chord. Dark blue dots are the root, the note the chord is named after.</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Chord</span>${keyChips('shpc', pc)}</div>
      <div class="th-bar"><span class="th-dim th-lbl">Kind</span><div class="th-chips">${Object.entries(QUALS).map(([id, x]) => chip('shq', id, GSH.q, esc(x.name))).join('')}</div></div>
      <h4 class="th-h">${esc(label)} all over the neck</h4>
      <p class="th-dim">Low to high. Click one to hear it. ${isStd() ? 'The shape names say which open chord it is, moved up. Of these, the <b>E shape</b> (root on the 6th string) and the <b>A shape</b> (root on the 5th) are the barre chords you\'ll use most.' : 'Found for your tuning, so they may differ from the usual standard-tuning shapes.'}</p>
      <div class="th-grid">${cards || '<p class="th-dim">No comfortable full shapes found in this tuning.</p>'}</div>
      <h4 class="th-h">Finding the root</h4>
      <p class="th-dim">A barre chord is named after its lowest note. ${esc(rootName)} is ${where}. Put the root of an E-shape barre on the 6th string, or an A-shape barre on the 5th, and you have that chord.</p>
      ${triads.length ? `<h4 class="th-h">Small shapes on the top three strings</h4>
        <p class="th-dim">Just three notes, ${esc(stringName(N - 3))}, ${esc(stringName(N - 2))} and ${esc(stringName(N - 1))} strings. Light and easy to move: great for a second guitar, funk, or playing along with a band. The same three notes are stacked in a different order each time (inversions), so the top note changes.</p>
        <div class="th-grid">${triadCards}</div>` : ''}`;
  }
  T.addTab('gshapes', {
    render: renderShapes,
    click(e, t) {
      if (!t) return false;
      if (t.dataset.shpc != null) { GSH.pc = +t.dataset.shpc; store('gshapes', GSH); T.render(); return true; }
      if (t.dataset.shq) { GSH.q = t.dataset.shq; store('gshapes', GSH); T.render(); return true; }
      return false;
    },
  });

  // ================================================================ Reading tab
  // A little tab: cols = [{ n: [[string (1 = highest), text], ...], above }]
  function tabSvg(cols, o = {}) {
    const tun = STD(), N = 6;
    const names = ['e', 'B', 'G', 'D', 'A', 'E'];
    const sp = 11, top = o.above === false ? 8 : 22, left = 16;
    const widths = cols.map((c) => Math.max(22, ...c.n.map(([, t]) => 7 * String(t).length + 12), c.above ? 7 * c.above.length : 0));
    const W = left + 10 + widths.reduce((a, b) => a + b, 0) + 10, H = top + sp * (N - 1) + 10;
    let h = `<svg class="tg-tab" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`;
    for (let s = 1; s <= N; s++) {
      const y = top + (s - 1) * sp;
      h += `<line x1="${left}" x2="${W - 4}" y1="${y}" y2="${y}" class="tl"/><text x="${left - 9}" y="${y + 3.5}" class="tn">${names[s - 1]}</text>`;
    }
    h += `<line x1="${left}" x2="${left}" y1="${top}" y2="${top + sp * (N - 1)}" class="tl"/><line x1="${W - 4}" x2="${W - 4}" y1="${top}" y2="${top + sp * (N - 1)}" class="tl"/>`;
    let x = left + 10;
    cols.forEach((c, i) => {
      const cx = x + widths[i] / 2;
      if (c.above) h += `<text x="${cx}" y="${top - 9}" class="ta">${esc(c.above)}</text>`;
      for (const [s, t] of c.n) {
        const y = top + (s - 1) * sp, w = 7 * String(t).length + 4;
        h += `<rect x="${cx - w / 2}" y="${y - 6}" width="${w}" height="12" class="tbg"/><text x="${cx}" y="${y + 4}" class="tt">${esc(t)}</text>`;
      }
      x += widths[i];
    });
    return h + '</svg>';
  }
  const TAB_ROWS = [
    ['Lines are strings', tabSvg([{ n: [] }, { n: [] }, { n: [] }]), 'Six lines for six strings. The <b>top line is the thinnest string</b> (high e) and the bottom line the thickest (low E): upside down from how you look at the guitar, but the right way up as you hold it on your lap. The letters show the tuning.'],
    ['Numbers are frets', tabSvg([{ n: [[3, '0']] }, { n: [[3, '2']] }, { n: [[2, '0']] }, { n: [[2, '1']] }, { n: [[2, '3']] }]), 'Play that string at that fret. <b>0</b> means the open string. Read left to right, one note after another.'],
    ['Stacked numbers: together', tabSvg([{ n: [[1, '3'], [2, '0'], [3, '0'], [4, '0'], [5, '2'], [6, '3']], above: 'G' }, { n: [[1, '2'], [2, '3'], [3, '2'], [4, '0']], above: 'D' }]), 'Numbers in a column are played at the same time: a chord. Strum them, or pick them together. A string with no number isn\'t played.'],
    ['× : muted', tabSvg([{ n: [[4, 'x'], [5, 'x'], [6, 'x']] }, { n: [[5, '3'], [4, '2'], [3, '0'], [2, '1'], [1, 'x']] }]), 'An <b>x</b> is a dead note: rest your fretting hand on the string so it goes "chk" with no pitch. In a chord, it means don\'t let that string sound.'],
    ['h and p: hammer-on, pull-off', tabSvg([{ n: [[3, '5h7']] }, { n: [[3, '7p5']] }]), '<b>5h7</b>: pick fret 5, then slam another finger down on fret 7 without picking again. <b>7p5</b>: the other way, flick the finger off so the lower note sounds. Karambit marks them <b>h</b> and <b>p</b>.'],
    ['/ and \\ : slides', tabSvg([{ n: [[3, '5/7']] }, { n: [[3, '9\\7']] }]), 'Pick the first note, then slide the same finger along the string to the second, keeping the pressure on. <b>/</b> slides up, <b>\\</b> slides down. Karambit shows a slide as a slanted band between the two notes.'],
    ['b and r: bends', tabSvg([{ n: [[2, '7b9'] ], above: 'full' }, { n: [[2, '7b8']], above: '½' }, { n: [[2, '7b9r7']] }]), 'Push the string sideways to raise the note. <b>7b9</b>: fret 7, bent until it sounds like fret 9 (a <b>full</b> bend, two frets). <b>½</b> is a half bend (one fret). <b>r</b> releases it back down. Karambit\'s bent notes curve over and are marked ↑ full or ↑ ½.'],
    ['~ : vibrato', tabSvg([{ n: [[2, '7~~~']] }]), 'Shake the note by bending it slightly up and down, over and over. It makes long notes sing.'],
    ['P.M. : palm mute', tabSvg([{ n: [[6, '0']], above: 'P.M.' }, { n: [[6, '0']], above: '- - -' }, { n: [[6, '0']], above: '- - -' }, { n: [[6, '0']], above: '- -|' }]), 'Rest the edge of your picking hand on the strings, right by the bridge, for a short, chunky sound. The dashes show how long to keep it there.'],
    ['<12> : harmonics', tabSvg([{ n: [[3, '<12>'], [4, '<12>']] }, { n: [[2, '<7>']], above: 'N.H.' }]), 'Touch the string lightly right above the fret wire (don\'t press it down) and pick: a bell-like tone. Best at frets 12, 7 and 5. <b>A.H.</b> and <b>P.H.</b> are artificial and pinch harmonics, made with the picking hand. Karambit marks them <b>harm.</b>'],
    ['Strums and picking', tabSvg([{ n: [[1, '0'], [2, '1'], [3, '0']], above: '↓' }, { n: [[1, '0'], [2, '1'], [3, '0']], above: '↓' }, { n: [[1, '0'], [2, '1'], [3, '0']], above: '↑' }]), '<b>↓</b> strum down (toward the floor), <b>↑</b> strum up. For single notes, <b>⊓</b> means pick down and <b>∨</b> pick up. "let ring" means hold the notes so they overlap.'],
  ];
  function renderTab() {
    return `<div class="th-explain th-narrow"><h3>Reading tab</h3>
        <p><b>Tab</b> (tablature) shows <i>where</i> to play each note: which string and which fret. It's how most guitar music is shared. On its own it doesn't show <i>how long</i> notes last; good tabs (and Karambit's tab strip) add stems and beams underneath, read like normal rhythm (see <a href="#" data-go="rhythm">Rhythm</a>).</p></div>
      <div class="tg-tabrows">${TAB_ROWS.map(([title, svg, text]) => `<div class="tg-tabrow"><div class="tg-tabpic">${svg}</div><div><h4>${esc(title)}</h4><p>${text}</p></div></div>`).join('')}</div>
      <h4 class="th-h">A few more things</h4>
      <ul class="th-list">
        <li><b>Capo</b>: a tab that says "capo 2" counts frets from the capo, so <b>0</b> means the capo's fret. Karambit does the same when you set a capo in Guitar setup.</li>
        <li><b>Other tunings</b>: check the letters at the start of the tab (or a note like "Drop D"). Tune to match, or the fret numbers will be wrong.</li>
        <li><b>Sheet music for guitar</b> is written an octave higher than it sounds, so it fits on the treble staff (the clef often has a little 8 under it). Turn on "Notes + tab" on the Score page to see both together.</li>
      </ul>`;
  }
  T.addTab('gtab', { render: renderTab });

  // ================================================================ Find the note (practice)
  const FD = Object.assign({ strings: null, range: 12, acc: false }, store('gfind') || {});
  let fq = null, flock = false, fflash = null, fTimer = null, fLast = 0;
  const fst = { right: 0, wrong: 0, streak: 0, best: store('gfindBest') || 0, times: [] };
  const activeStrings = () => { const N = tuning().length; const s = (FD.strings || []).filter((i) => i < N); return s.length ? s : [...Array(N).keys()]; };

  function newFind() {
    const tun = tuning(), ss = activeStrings();
    let tries = 0, q;
    do {
      const s = ss[Math.floor(Math.random() * ss.length)];
      let pc;
      do pc = Math.floor(Math.random() * 12); while (!FD.acc && [1, 3, 6, 8, 10].includes(pc));
      const frets = [];
      for (let f = 0; f <= FD.range; f++) if ((tun[s] + f) % 12 === pc) frets.push(f);
      const flat = [1, 3, 6, 8, 10].includes(pc) && Math.random() < 0.5;
      q = { s, pc, frets, midis: frets.map((f) => tun[s] + f), name: (flat ? FLAT : SHARP)[pc], at: performance.now() };
    } while ((!q.frets.length || (fq && fq.s === q.s && fq.pc === q.pc)) && ++tries < 40);
    fq = q;
    flock = false;
  }
  function fSetFlash(kind, html, ms) {
    fflash = { kind, html };
    clearTimeout(fTimer);
    if (ms) fTimer = setTimeout(() => { fflash = null; if (T.tab === 'gfind' && T.isOpen) T.render(); }, ms);
    T.render();
  }
  function findAnswer(midi, source, fret) {
    if (!fq || flock) return;
    const now = performance.now(), tun = tuning();
    const mic = source === 'mic' || source === 'mic-any';
    if (mic && now - fq.at < 250) return;
    const right = fret != null ? fq.frets.includes(fret) : fq.midis.includes(midi);
    if (right) {
      fst.right++; fst.streak++;
      fst.times.push(now - fq.at);
      if (fst.times.length > 20) fst.times.shift();
      if (fst.streak > fst.best) { fst.best = fst.streak; store('gfindBest', fst.best); }
      flock = true;
      const at = fret != null ? fret : midi - tun[fq.s];
      fSetFlash('good', `✓ <b>${esc(fq.name)}</b> is fret ${fq.frets.join(' and ')} on the ${esc(stringName(fq.s))} string`);
      fq.found = at;
      setTimeout(() => { fflash = null; newFind(); if (T.tab === 'gfind' && T.isOpen) T.render(); }, 1100);
    } else {
      if (mic && now - fLast < 300) return;
      fLast = now;
      fst.wrong++; fst.streak = 0;
      const f = fret != null ? fret : midi - tun[fq.s];
      const heard = (fq.name.includes('♭') ? FLAT : SHARP)[((midi % 12) + 12) % 12];
      fSetFlash('bad', `✗ That's <b>${esc(heard)}</b>${f >= 0 && f <= 24 ? ` (fret ${f} on this string)` : ''}. Try again.`, 1500);
      fq.miss = f;
    }
  }
  function renderFind() {
    if (!fq) newFind();
    const tun = tuning(), N = tun.length, ss = activeStrings();
    const mic = P.Input.mic.on;
    const avg = fst.times.length ? (fst.times.reduce((a, b) => a + b, 0) / fst.times.length / 1000).toFixed(1) + ' s' : '–';
    const dots = [];
    if (fflash && fflash.kind === 'good') fq.frets.forEach((f) => dots.push({ s: fq.s, f, cls: 'good', label: fq.name }));
    if (fflash && fflash.kind === 'show') fq.frets.forEach((f) => dots.push({ s: fq.s, f, cls: 'root', label: fq.name }));
    if (fflash && fflash.kind === 'bad' && fq.miss != null && fq.miss >= 0 && fq.miss <= FD.range) dots.push({ s: fq.s, f: fq.miss, cls: 'bad' });
    const strChips = [...Array(N).keys()].reverse().map((s) => `<button data-fdstr="${s}" class="${ss.includes(s) ? 'on' : ''}" title="The ${esc(stringName(s, tun))} string (${stringOrd(s)})">${esc(stringName(s, tun).replace(/^(low|high) /, ''))}<sub>${N - s}</sub></button>`).join('');
    return `<div class="th-explain th-narrow"><h3>Find the note</h3>
        <p>A note and a string come up: find that note on that string and play it, with the microphone on, or click the spot on the neck. A few minutes a day and you'll know the neck by heart. (See the layout in <a href="#" data-go="gneck">Notes on the neck</a>.)</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Strings</span><div class="th-chips">${strChips}</div>
        <span class="th-dim th-lbl">Frets</span><div class="th-seg">${chip('fdrange', 5, FD.range, '0–5')}${chip('fdrange', 12, FD.range, '0–12')}</div>
        <label class="th-check"><input type="checkbox" data-fdacc="1" ${FD.acc ? 'checked' : ''}> Sharps &amp; flats</label></div>
      ${mic ? '' : '<div class="th-note">🎤 The microphone is off. <button data-micon="1">Turn it on</button> to answer on your guitar, or click the neck.</div>'}
      <div class="tg-find ${fflash ? fflash.kind : ''}">
        <div class="tg-find-q">Find <b>${esc(fq.name)}</b> on the <b>${esc(stringName(fq.s))}</b> string <span class="th-dim">(${stringOrd(fq.s)})</span></div>
        <div class="tg-wide">${neckSvg({ f0: 0, f1: FD.range === 5 ? 7 : 13, hl: fq.s, pick: fq.s, dots })}</div>
        <div class="tg-find-msg">${fflash ? fflash.html : '<span class="th-dim">Play it, or click the spot on the lit-up string.</span>'}</div>
      </div>
      <div class="tg-find-foot">
        <div class="th-stats"><div><b>${fst.right}</b><span>right</span></div><div><b>${fst.wrong}</b><span>wrong</span></div>
          <div><b>${fst.streak}</b><span>in a row</span></div><div><b>${fst.best}</b><span>best run</span></div><div><b>${avg}</b><span>avg. time</span></div></div>
        <div class="th-read-btns"><button data-fdskip="1">Skip</button><button data-fdshow="1">Show me</button></div>
      </div>
      <h4 class="th-h">Tips</h4>
      <ul class="th-list">
        <li>Start with the <b>two lowest strings</b> and natural notes only: they're where barre chords get their names.</li>
        <li>Count from a landmark you know: the open string, fret 5, fret 7 or fret 12 (the open note again).</li>
        <li>Say the note name out loud as you play it. It sticks much faster.</li>
      </ul>`;
  }
  T.addTab('gfind', {
    render: renderFind,
    micTargets: () => (fq && !flock ? fq.midis : []),
    onNote: (midi, source) => findAnswer(midi, source),
    leave() { clearTimeout(fTimer); fflash = null; },
    click(e, t) {
      const spot = e.target.closest('[data-ffret]');
      if (spot && fq) {
        const f = +spot.dataset.ffret;
        P.Synth.play(tuning()[fq.s] + f, 0.7, 80);
        findAnswer(tuning()[fq.s] + f, 'click', f);
        return true;
      }
      if (!t) return false;
      if (t.dataset.fdstr != null) {
        const s = +t.dataset.fdstr, cur = activeStrings();
        const next = cur.includes(s) ? cur.filter((x) => x !== s) : cur.concat(s);
        FD.strings = next.length ? next : cur;
        store('gfind', FD); newFind(); fflash = null; T.render(); return true;
      }
      if (t.dataset.fdrange) { FD.range = +t.dataset.fdrange; store('gfind', FD); newFind(); fflash = null; T.render(); return true; }
      if (t.dataset.fdskip) { fst.streak = 0; fflash = null; newFind(); T.render(); return true; }
      if (t.dataset.fdshow) { fst.streak = 0; P.Synth.play(fq.midis[0], 0.9, 80); fSetFlash('show', `It's here: fret ${fq.frets.join(' and ')}. Play it to carry on.`); return true; }
      if (t.dataset.micon) { $('micBtn').click(); setTimeout(() => T.isOpen && T.tab === 'gfind' && T.render(), 800); return true; }
      return false;
    },
    after(body) {
      const box = body.querySelector('[data-fdacc]');
      if (box) box.onchange = () => { FD.acc = box.checked; store('gfind', FD); newFind(); fflash = null; T.render(); };
    },
  });

  // ================================================================ This song: a capo to make the chords easier
  // The open chords everyone learns first (and two near-open ones), as "root:kind"
  const EASY = new Map();
  [['C', 1], ['A', 1], ['G', 1], ['E', 1], ['D', 1], ['Am', 1], ['Em', 1], ['Dm', 1], ['A7', 1], ['B7', 0.8], ['C7', 1], ['D7', 1], ['E7', 1], ['G7', 1],
    ['Am7', 1], ['Em7', 1], ['Dm7', 1], ['Cmaj7', 1], ['Fmaj7', 0.9], ['Amaj7', 1], ['Dmaj7', 1], ['Gmaj7', 0.9], ['Asus2', 1], ['Asus4', 1], ['Dsus2', 1], ['Dsus4', 1],
    ['Esus4', 1], ['Cadd9', 1], ['E5', 1], ['A5', 1], ['D5', 1], ['G5', 1], ['F', 0.4], ['Bm', 0.4], ['Bm7', 0.8], ['Fm', 0.3]].forEach(([n, w]) => {
    const c = P.Guitar.parseChord(n);
    if (c) EASY.set(c.rootPc + ':' + c.sym, w);
  });
  function capoHelper(used) {
    if (!used.length) return '';
    if (!isStd()) return '';
    const total = used.reduce((a, u) => a + u.count, 0);
    const kindOf = (u) => String(u.id).split(':')[1] || '';
    const suffix = (u) => u.symbol.replace(/^[A-G][♯♭#b]?/, '');
    const opts = [];
    for (let capo = 0; capo <= 7; capo++) {
      let score = 0;
      const shapes = used.map((u) => {
        const pc = (u.rootPc - capo + 12) % 12;
        const w = EASY.get(pc + ':' + kindOf(u)) || 0;
        score += w * u.count;
        return { name: KEY_NAMES[pc] + suffix(u), pc, u, easy: w >= 0.8 };
      });
      opts.push({ capo, score: score / total, shapes });
    }
    const none = opts[0];
    const best = opts.slice().sort((a, b) => b.score - a.score || a.capo - b.capo).filter((o) => o.capo > 0 && o.score > none.score + 0.1).slice(0, 2);
    const row = (o) => {
      const top = o.shapes.slice(0, 6);
      return `<div class="tg-capo"><div class="tg-capo-head"><b>${o.capo ? `Capo ${o.capo}` : 'No capo'}</b><span class="th-dim">${Math.round(o.score * 100)}% easy open shapes</span></div>
        <div class="tg-capo-list">${top.map((s) => {
          const v = chordShape(s.pc, s.u.midis.map((m) => m - s.u.rootPc + s.pc), kindOf(s.u), 'capo:' + s.name);
          return `<div class="tg-capo-ch${s.easy ? ' easy' : ''}"><span>${esc(s.name)}</span>${v ? v.svg : ''}</div>`;
        }).join('')}${o.shapes.length > 6 ? `<span class="th-dim">+${o.shapes.length - 6} more</span>` : ''}</div></div>`;
    };
    return `<h4 class="th-h">Easier with a capo?</h4>
      <p class="th-dim">${best.length
        ? `With a capo you play simpler open shapes and they sound in the song's key. The chord names below are the <b>shapes you hold</b> behind the capo. Set the capo in Guitar setup and Karambit shows the tab to match.`
        : `The chords in this song are ${none.score >= 0.75 ? 'already easy shapes without a capo.' : "no easier with a capo: barre chords it is (see Chord shapes up the neck)."}`}</p>
      ${best.length ? row(none) + best.map(row).join('') : ''}`;
  }

  P.TheoryGuitar = { on, neckFor, chordCard, songCard, capoHelper, pickScale, _test: { positions, shapesUpNeck, topTriads, cagedName, SCALES, QUALS } };
})();
