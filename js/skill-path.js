// Skill progression: ten pieces from a first day at the piano to a skilled (but reachable) player, and a
// showpiece after them, at the bottom of the piano library. All are old enough to be free to use.
// A step is done when a play-through (Wait for me or Play along) finishes at 85% or better, or when you tick it.
// The first three are written in demo.js; the rest are MIDI files in songs/, editions from the Mutopia Project
// (mutopiaproject.org): see songs/SOURCES.txt.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const DONE_AT = 85;
  const BEST = 'karambit.best'; // { songKey: best accuracy % }
  const TICK = 'karambit.skillDone'; // { step id: true }, ticked by hand
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch (e) { return {}; } };
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  const STEPS = [
    { id: 'mary', title: 'Mary Had a Little Lamb', by: 'Traditional', learn: 'Right hand only, three notes', demo: 'mary' },
    { id: 'ode', title: 'Ode to Joy', by: 'Beethoven', learn: 'Five notes, and a left hand that holds one note', demo: 'ode' },
    { id: 'twinkle', title: 'Twinkle Twinkle Little Star', by: 'Traditional', learn: 'Both hands moving at the same time', demo: 'twinkle' },
    { id: 'minuet', title: 'Minuet in G', by: 'Petzold', learn: 'Each hand plays its own tune', piece: 'minuet' },
    { id: 'prelude', title: 'Prelude in C', by: 'Bach', learn: 'Chords played one note at a time, evenly', piece: 'prelude' },
    { id: 'elise', title: 'Für Elise', by: 'Beethoven', learn: 'Pedal, and the tune passes between hands', piece: 'elise' },
    { id: 'gymno', title: 'Gymnopédie No. 1', by: 'Satie', learn: 'Left hand jumps between bass note and chord', piece: 'gymno' },
    { id: 'entertainer', title: 'The Entertainer', by: 'Joplin', learn: 'Off-beat rhythms over a bouncing left hand', piece: 'entertainer' },
    { id: 'nocturne', title: 'Nocturne Op. 9 No. 2', by: 'Chopin', learn: 'Wider stretches, ornaments, freer timing', piece: 'nocturne' },
    { id: 'clair', title: 'Clair de Lune', by: 'Debussy', learn: 'A long piece: soft control and careful pedal', piece: 'clair' },
  ];
  const SHOWPIECE = { id: 'fantaisie', title: 'Fantaisie-Impromptu', by: 'Chopin', learn: 'Fast, uneven rhythms in each hand at once', piece: 'fantaisie' };

  // Each step's song, built in
  function songFor(step) {
    if (step.demo) return { key: 'demo:' + step.demo, attr: `data-demo="${step.demo}"` };
    return { key: 'piece:' + step.piece, attr: `data-piece="${step.piece}"` };
  }
  // Gymnopédie: this edition writes the left hand's chords (beat 2 of each bar) on the top staff. They're
  // played with the left hand, so they go there: the chord under the tune, or all of a chord on its own.
  function chordsToLeft(song) {
    const at = new Map();
    for (const n of song.notes) if (n.hand === 'R') { const k = n.start.toFixed(3); if (!at.has(k)) at.set(k, []); at.get(k).push(n); }
    for (const g of at.values()) {
      if (g.length < 3) continue;
      g.sort((a, b) => a.midi - b.midi);
      const chord = g.length === 3 && g[2].midi <= 69 ? g : g.slice(0, -1);
      for (const n of chord) n.hand = 'L';
    }
  }
  // A piece from songs/, as a song to open
  async function loadPiece(id) {
    const step = STEPS.concat(SHOWPIECE).find((s) => s.piece === id);
    if (!step) throw new Error('No such piece');
    const r = await fetch('songs/' + id + '.mid');
    if (!r.ok) throw new Error('its file is missing');
    const song = P.parseMidi(await r.arrayBuffer());
    if (id === 'gymno') chordsToLeft(song);
    return { song, title: step.title + ' (' + step.by + ')' };
  }

  function row(step, n, songs, best, ticks) {
    const song = songFor(step);
    const acc = song && best[song.key] != null ? best[song.key] : null;
    const done = ticks[step.id] || (acc != null && acc >= DONE_AT);
    const auto = acc != null && acc >= DONE_AT;
    const play = `<div class="lib-row sk-open" ${song.attr} title="Open ${esc(step.title)}"><span class="name">▶ Play</span></div>`;
    return `<div class="sk-step${done ? ' done' : ''}${n ? '' : ' show'}" data-step="${step.id}">
      <button class="sk-tick" data-sktick="${step.id}" ${auto ? 'disabled' : ''} title="${auto ? `Done: you played it at ${acc}%` : done ? 'Done (ticked by you). Click to untick' : `Tick it when you can play it (or finish a play-through at ${DONE_AT}% or better)`}">${done ? '✓' : n || '★'}</button>
      <div class="sk-text"><div class="sk-title">${esc(step.title)} <span>${esc(step.by)}</span></div><div class="sk-learn">${esc(step.learn)}</div></div>
      ${acc != null ? `<span class="sk-best" title="Your best play-through">${acc}%</span>` : ''}
      ${play}
    </div>`;
  }

  function render(box, songs) {
    if (!box) return;
    const best = read(BEST), ticks = read(TICK);
    const doneCount = STEPS.filter((s) => ticks[s.id] || best[songFor(s).key] >= DONE_AT).length;
    box.innerHTML = `<div class="sk-bar"><div style="width:${doneCount * 10}%"></div><span>${doneCount} of ${STEPS.length} done</span></div>
      <div class="sk-list">${STEPS.map((s, i) => row(s, i + 1, songs, best, ticks)).join('')}</div>
      <div class="sk-show-h">Showpiece</div>
      <div class="sk-list">${row(SHOWPIECE, 0, songs, best, ticks)}</div>
      <p class="sk-credit">Editions 4–10 and the showpiece: <a href="https://www.mutopiaproject.org" target="_blank" rel="noopener">Mutopia Project</a>, public domain. Nocturne Op. 9 No. 2 typeset by Renato Biolcati Rinaldi, <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener">CC BY-SA 3.0</a>.</p>`;
    box.onclick = (e) => {
      const t = e.target.closest('[data-sktick]');
      if (!t) return;
      e.stopPropagation();
      const all = read(TICK);
      if (all[t.dataset.sktick]) delete all[t.dataset.sktick]; else all[t.dataset.sktick] = true;
      localStorage.setItem(TICK, JSON.stringify(all));
      render(box, songs);
    };
  }

  // A finished play-through: keep the best accuracy for the song
  function record(songKey, acc) {
    if (!songKey || acc == null) return;
    const all = read(BEST);
    if (all[songKey] == null || acc > all[songKey]) { all[songKey] = acc; localStorage.setItem(BEST, JSON.stringify(all)); }
  }

  P.SkillPath = { render, record, loadPiece };
})();
