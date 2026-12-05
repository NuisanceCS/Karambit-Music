// Music theory > This song: the open song's key, its scale, every chord it uses with its number in the key,
// and the chord patterns it repeats most.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const T = P.Theory, L = T.lib;
  const { esc } = L;
  let timers = [];

  const stop = () => { L.stopSound(); timers.forEach(clearTimeout); timers = []; document.querySelectorAll('.th-prog.playing').forEach((b) => b.classList.remove('playing')); };

  // The scales page lists each key once; find the same key there (G♭ major is shown as F♯ major...)
  function scalesPageKey(key) {
    const list = key.minor ? ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'] : ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    return list.find((k) => L.note(k).pc === key.tonic);
  }

  // Every chord the song uses, with its inversions counted together: { symbol, numeral, count, midis, rootPc, also: [G/B...] }
  function chordsUsed(S) {
    const map = new Map();
    for (const c of S.chords || []) {
      const k = c.chord.rootPc + ':' + c.chord.sym;
      const plain = c.chord.symbol.split('/')[0];
      if (!map.has(k)) {
        // shown close together in root position from around middle C, so the shape is easy to see
        const root = 60 + c.chord.rootPc - (c.chord.rootPc > 6 ? 12 : 0);
        // a chord sheet has names but no notes: build them from the chord's own intervals
        const src = c.midis.length ? c.midis : (c.chord.iv || c.chord.pcs.map((p) => p - c.chord.rootPc)).map((i) => 60 + c.chord.rootPc + i);
        const ivs = [...new Set(src.map((m) => (m - c.chord.rootPc + 120) % 12))].sort((a, b) => a - b);
        const full = c.chord.full || ((P.chordName && P.chordName(src)) || {}).full || plain;
        // in the key if every note is one of the key's own (in minor, the raised 7th counts too)
        const scale = new Set((S.musicKey.minor ? L.MINOR.concat(11) : L.MAJOR).map((x) => (x + S.musicKey.tonic) % 12));
        const inKey = ivs.every((i) => scale.has((c.chord.rootPc + i) % 12));
        map.set(k, { id: k, symbol: plain, numeral: c.numeral, count: 0, midis: ivs.map((i) => root + i), full: full.split(',')[0], rootPc: c.chord.rootPc, also: new Set(), inKey });
      }
      const u = map.get(k);
      u.count++;
      if (c.chord.symbol !== plain) u.also.add(c.chord.symbol);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }

  // The chord patterns (4 chords in a row, or 3) the song repeats most
  function commonProgressions(S, used) {
    const list = S.chords || [];
    const sides = new Set(list.map((c) => c.side));
    const seq = [];
    for (const c of list) {
      if (sides.size > 1 && c.side !== 'left') continue; // both hands' harmony when there is one
      const k = c.chord.rootPc + ':' + c.chord.sym; // inversions count as the same chord
      if (!seq.length || seq[seq.length - 1] !== k) seq.push(k);
    }
    const byName = new Map(used.map((u) => [u.id, u]));
    for (const n of [4, 3]) {
      const counts = new Map();
      for (let i = 0; i + n <= seq.length; i++) {
        const g = seq.slice(i, i + n);
        if (new Set(g).size < 2) continue;
        const k = g.join('|');
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      const top = [...counts.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 4);
      if (top.length) return top.map(([k, c]) => ({ chords: k.split('|').map((s) => byName.get(s)), count: c }));
    }
    return [];
  }

  function card(u) {
    if (P.TheoryGuitar && P.TheoryGuitar.on()) return P.TheoryGuitar.songCard(u);
    const outside = !u.inKey;
    const also = [...u.also].slice(0, 3);
    return `<button class="th-card" ${L.data(u.midis)} title="Play ${esc(u.symbol)} (${esc(u.full)})">
      <span class="th-num">${esc(u.numeral || '')}</span><span class="th-sym">${esc(u.symbol)}</span>
      <span class="th-notes">${u.count}× in the song${outside ? ' · <span class="th-out">outside the key</span>' : ''}</span>
      ${L.keys(u.midis, u.midis[0], u.midis[0], Math.max(...u.midis))}
      ${also.length ? `<span class="th-dim th-small">also as ${esc(also.join(', '))}${u.also.size > 3 ? '…' : ''}</span>` : ''}
    </button>`;
  }

  function render() {
    const S = P.app && P.app.state;
    if (!S || !S.song) {
      return `<div class="th-empty"><h3>No song open</h3><p class="th-dim">Open a song from your library, then come back here to see what key it's in, which chords it uses and how they fit together.</p></div>`;
    }
    const key = S.musicKey;
    if (!key) return `<div class="th-empty"><h3>${esc(S.song.title)}</h3><p class="th-dim">This song doesn't have enough notes to work out its key.</p></div>`;
    const info = S.song.info || {};
    const tonic = L.note(key.tonicName.replace('♯', '#').replace('♭', 'b'));
    const steps = key.minor ? L.MINOR : L.MAJOR;
    const notes = L.scaleOf(tonic, steps);
    const base = L.baseOf(tonic.pc);
    const scaleMidis = steps.map((s) => base + s).concat(base + 12);
    const used = chordsUsed(S);
    const progs = commonProgressions(S, used);
    const inKey = used.filter((u) => u.inKey);
    const share = used.length ? Math.round((100 * inKey.reduce((a, u) => a + u.count, 0)) / used.reduce((a, u) => a + u.count, 0)) : 0;
    const pageKey = scalesPageKey(key);
    const how = key.guessed
      ? (info.keyFifths != null ? 'The key signature fits both a major and a minor key; the notes say it is this one.' : "The file doesn't say, so this was worked out from which notes the song uses most.")
      : 'From the key signature in the music.';

    let h = `<div class="th-scale th-song-head">
      <div class="th-scale-head">
        <div>
          <div class="th-dim">${esc(S.song.title)}</div>
          <h3>${esc(key.name)}${key.guessed ? ' <span class="th-tag">guessed</span>' : ''}</h3>
          <div class="th-dim">${esc(how)} Key signature: ${L.keySignature(notes)}.${info.keyChanges ? ' <b>The key changes during the song</b>, so later chords may be numbered from the first key.' : ''}</div>
        </div>
        <button class="th-play" ${L.data(scaleMidis)} data-scale="1">▶ Play scale</button>
      </div>
      <div class="th-degrees">${notes.map((n, i) => `<button ${L.data([scaleMidis[i]])} title="Play ${esc(L.nameOf(n))}"><span class="th-deg">${i + 1}</span>${esc(L.nameOf(n))}</button>`).join('')}</div>
      ${L.keys(scaleMidis, base, base, base + 12)}
      <p class="th-dim th-steps"><a href="#" data-go="scales" data-gokey="${pageKey}" data-gomode="${key.minor ? 'minor' : 'major'}">See every chord in ${esc(key.name)} →</a></p>
    </div>`;

    if (!used.length) return h + '<p class="th-dim">No chords found: this song is single notes only.</p>';

    h += `<h4 class="th-h">The chords in this song</h4>
      <p class="th-dim">Most used first. The orange number is the chord's step in ${esc(key.name)}: capitals are major chords, small letters minor, ° diminished.
      ${share >= 80 ? `${share}% of the chords come straight from the key, so the song stays close to home.` : share >= 50 ? `${share}% come straight from the key; the rest add colour from outside it.` : `Only ${share}% come straight from the key: this song wanders a lot.`}</p>
      <div class="th-grid">${used.slice(0, showAll ? used.length : MAX).map(card).join('')}</div>
      ${used.length > MAX ? `<button class="th-mini th-more" data-smore="1">${showAll ? 'Show fewer' : `Show ${used.length - MAX} more (used now and then)`}</button>` : ''}`;

    if (progs.length) {
      h += `<h4 class="th-h">Patterns it repeats</h4>
        <p class="th-dim">Chord changes that come back again and again. Learn these and most of the song falls into place.</p>
        <div class="th-progs">${progs.map((p, k) => `<button class="th-prog" data-sprog="${k}">
          <span class="th-prog-nums">${p.chords.map((c) => esc(c.numeral || '?')).join(' – ')}</span>
          <span class="th-prog-chords">${p.chords.map((c) => esc(c.symbol)).join(' – ')}</span>
          <span class="th-dim">${p.count} times</span></button>`).join('')}</div>`;
    }
    const outside = used.filter((u) => !u.inKey).slice(0, showAll ? used.length : MAX);
    const eg = (list) => list.slice(0, 6).map((u) => `${u.symbol} = ${u.numeral}`).join(', ') + (list.length > 6 ? '…' : '');
    if (outside.length) {
      h += `<h4 class="th-h">About the chords from outside the key</h4><ul class="th-list">`;
      if (outside.some((u) => u.numeral.includes('/'))) h += `<li><b>V/x</b> ("five of x") is a borrowed dominant: a chord that pulls strongly toward the chord after the slash, like a mini key change. ${esc(eg(outside.filter((u) => u.numeral.includes('/'))))}.</li>`;
      if (outside.some((u) => /^[♭♯]/.test(u.numeral))) h += `<li><b>♭</b> or <b>♯</b> in front means the chord's root is a half step away from the key's own note. ${key.minor ? '' : '♭VII, ♭VI and ♭III are borrowed from the minor key and sound bold or bittersweet.'} ${esc(eg(outside.filter((u) => /^[♭♯]/.test(u.numeral))))}.</li>`;
      const other = outside.filter((u) => !/[/♭♯]/.test(u.numeral));
      if (other.length) h += `<li><b>Other colours</b>: chords on the key's own steps but with a changed note, like a minor chord where the key has a major one. ${esc(eg(other))}.</li>`;
      h += '</ul>';
    }
    if (P.TheoryGuitar && P.TheoryGuitar.on()) h += P.TheoryGuitar.capoHelper(used);
    h += `<label class="th-check"><input type="checkbox" id="thNumerals" ${S.opts.numerals ? 'checked' : ''}> Show these numbers next to the chord names on the falling notes</label>`;
    renderData = { progs };
    return h;
  }
  let renderData = { progs: [] };
  let showAll = false;
  const MAX = 18;

  T.addTab('song', {
    render,
    leave: stop,
    after() {
      const box = document.getElementById('thNumerals');
      if (box) box.onchange = () => { P.app.state.opts.numerals = box.checked; P.app.saveOpts(); };
    },
    click(e, t) {
      if (t && t.dataset.play) { stop(); return false; } // a chord card: stop the pattern, then it plays as usual
      if (t && t.dataset.smore) { showAll = !showAll; const y = document.getElementById('theory').scrollTop; T.render(); document.getElementById('theory').scrollTop = y; return true; }
      if (!t || !t.dataset.sprog) return false;
      stop();
      const p = renderData.progs[+t.dataset.sprog];
      if (!p) return true;
      t.classList.add('playing');
      p.chords.forEach((c, j) => timers.push(setTimeout(() => L.playChord(c.midis), j * 1000)));
      timers.push(setTimeout(() => t.classList.remove('playing'), p.chords.length * 1000));
      return true;
    },
  });
})();
