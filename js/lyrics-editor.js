// Lyrics editor: click a note (or a rest, for words sung over silence) in the sheet music to give it a word, change it or remove it, and pick
// colours for words. Edits are saved with the song in the library and show in the sheet, the lyrics
// bar and exported videos.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const $ = (id) => document.getElementById(id);
  const COLOURS = [
    { name: 'Default', c: null },
    { name: 'Red', c: '#e5383b' },
    { name: 'Orange', c: '#f28c28' },
    { name: 'Gold', c: '#d4a017' },
    { name: 'Green', c: '#2fb36b' },
    { name: 'Teal', c: '#1fa5a0' },
    { name: 'Purple', c: '#8e5cf0' },
    { name: 'Pink', c: '#e0479e' },
  ];

  let S = null;         // the app's state
  let open = false;
  let song = null, libId = null;
  let sel = null;       // the note being edited: {mi, g, q, verse}
  let colour = null;    // colour of the word being edited (null = default)
  let pen = null;       // colour new words get: the last one picked
  let history = [];     // earlier versions of the lyrics, for Undo
  let atFile = false;   // lyrics were just reset to the file's
  let redrawTimer = 0, saveTimer = 0, dirty = false;
  // Drawing the music again takes a moment on a long song (a second or so), and nothing can be typed meanwhile.
  // So while words are being typed each one is shown on the music straight away (showPending), and the music is
  // drawn again only once typing stops for a while, or the editor closes. (Undo and reset draw it soon.)
  const IDLE = 6000;
  let lastKeyAt = 0;
  let drag = null;
  let surf = null;      // where notes are picked: the sheet strip (strip) or the score page (P.ScorePage.lyrics)
  let stripDirty = false; // words changed on the score page: the strip is drawn again when the editor closes

  // The sheet strip, as a place to pick notes (the score page gives the same, P.ScorePage.lyrics)
  const strip = {
    get ready() { return P.Sheet.ready; },
    findNote: (mi, q, g) => P.Sheet.findNote(mi, q, g),
    stepNote: (n, d) => P.Sheet.stepNote(n, d),
    noteAt: (x, y) => P.Sheet.noteAt(x, y),
    noteRect: (n) => P.Sheet.noteRect(n),
    view: () => $('sheetWrap').getBoundingClientRect(),
    // bring a note into view if it's off the edge of the strip (keeping room for the popover)
    ensureVisible(n) {
      const r = P.Sheet.noteRect(n);
      const w = $('sheetWrap').getBoundingClientRect();
      if (r.x < w.left + 80 || r.x > w.right - 200) P.app.seekTo(clampTime(timeOf(n)));
    },
    showPending(n, text, c) {
      const note = P.Sheet.findNote(n.mi, n.q, n.g);
      if (!note) return;
      const box = P.Sheet.container;
      const key = `${n.mi}:${n.q}:${n.g}`;
      let el = box.querySelector(`[data-pending="${key}"]`);
      if (!el) {
        el = document.createElement('span');
        el.className = 'lyr-pending';
        el.dataset.pending = key;
        box.appendChild(el);
      }
      el.textContent = text;
      el.style.left = note.x + 'px';
      el.style.top = note.bottom + 30 + 'px';
      el.style.color = c || '#000';
      el.style.fontWeight = c ? '700' : '400';
    },
    async redraw() {
      await P.Sheet.load($('sheet'), song);
      P.app.sizeSheet(); // words added or removed can change the score's height
    },
  };
  const onPage = () => surf && surf !== strip;

  const canEdit = () => S && S.song && S.song.applyLyrics && /^lib:/.test(S.songKey || '');
  const copyItems = () => (song.lyricItems || []).map((it) => ({ ...it }));
  const sameSpot = (it, n, verse) => it.mi === n.mi && it.g === n.g && Math.abs(it.q - n.q) < 1e-3 && (it.verse || 1) === verse;

  // ---------------------------------------------------------------- opening and closing
  // page: edit on the score page (else in the sheet strip)
  function openEditor(page) {
    if (!canEdit()) return;
    if (open) closeEditor();
    if (page) {
      if (!P.ScorePage.editable) return;
      surf = P.ScorePage.lyrics;
    } else {
      if (!S.song.xml) {
        P.app.showToast('This song has no sheet music, and words are added by clicking notes in the sheet music.', 5000);
        return;
      }
      if (!P.Sheet.ready || $('sheetWrap').classList.contains('hidden')) {
        P.app.showToast('Turn on <b>Show sheet music</b> in Settings to edit lyrics: you pick notes in the sheet.');
        return;
      }
      if (S.opts.sheetMin) P.app.setSheetMin(false); // you pick notes in the sheet, so bring it back
      surf = strip;
    }
    stripDirty = false;
    if (S.playing) P.app.togglePlay();
    open = true;
    song = S.song;
    libId = S.songKey.slice(4);
    history = [];
    atFile = false;
    S.lyricEditing = true;
    document.body.classList.add('lyr-editing');
    document.body.classList.toggle('lyr-on-page', onPage());
    $('lyrDock').hidden = false;
    $('lyrDock').classList.toggle('on-page', onPage());
    const hint = $('lyrDock').querySelector('.lyr-dock-hint');
    hint.textContent = onPage() ? hint.dataset.page : hint.dataset.strip;
    $(onPage() ? 'spLyrics' : 'lyrEditBtn').classList.add('on');
  }

  async function closeEditor() {
    if (!open) return;
    commit();
    hidePopover();
    open = false;
    S.lyricEditing = false;
    document.body.classList.remove('lyr-editing', 'lyr-on-page');
    $('lyrDock').hidden = true;
    $('lyrEditBtn').classList.remove('on');
    $('spLyrics').classList.remove('on');
    $('lyrHover').hidden = true;
    clearTimeout(redrawTimer);
    if (dirty) await redraw();
    flushSave();
    // (changed on the score page: the strip too, now)
    if (stripDirty && S.song === song) {
      stripDirty = false;
      try { await strip.redraw(); } catch (e) { console.warn('Redrawing the sheet failed', e); }
    }
    surf = null;
  }

  // ---------------------------------------------------------------- choosing a note
  // Which verse a click means: in a repeated bar, the time through that's nearest the playhead
  function verseFor(mi) {
    const places = song.measures.filter((m) => m.index === mi);
    if (places.length < 2) return 1;
    let best = 0, dist = Infinity;
    places.forEach((m, k) => {
      const d = S.time < m.start ? m.start - S.time : S.time > m.end ? S.time - m.end : 0;
      if (d < dist) { dist = d; best = k; }
    });
    return best + 1;
  }

  function timeOf(n) {
    let pick = null, dist = Infinity;
    for (const m of song.measures) {
      if (m.index !== n.mi) continue;
      const d = Math.abs(m.start - S.time);
      if (d < dist) { dist = d; pick = m; }
    }
    if (!pick) return S.time;
    return pick.start + (pick.lenQ ? n.q / pick.lenQ : 0) * (pick.end - pick.start);
  }

  function select(n) {
    commit();
    sel = { mi: n.mi, g: n.g, q: n.q, verse: verseFor(n.mi) };
    const it = (song.lyricItems || []).find((x) => sameSpot(x, sel, sel.verse));
    const input = $('lyrInput');
    input.value = it ? it.text + (it.joinNext ? '-' : '') : '';
    colour = it ? it.color || null : pen;
    drawSwatches();
    $('lyrPop').hidden = false;
    surf.ensureVisible(n);
    placePopover();
    input.focus();
    input.select();
  }

  function step(dir) {
    if (!sel) return;
    const here = surf.findNote(sel.mi, sel.q, sel.g);
    const next = here && surf.stepNote(here, dir);
    if (next) select(next);
    else { commit(); hidePopover(); }
  }

  function hidePopover() {
    $('lyrPop').hidden = true;
    $('lyrSel').hidden = true;
    sel = null;
  }

  const clampTime = (t) => Math.max(0, Math.min(t, song.duration || t));

  // ---------------------------------------------------------------- changing words
  // Save what's in the box for the selected note. "word-" joins it to the next syllable; empty removes it.
  function commit() {
    if (!sel || !song) return;
    let text = $('lyrInput').value.replace(/\s+/g, ' ').trim();
    let join = false;
    if (/-$/.test(text)) { join = true; text = text.replace(/-+$/, '').trim(); }
    const items = copyItems();
    const i = items.findIndex((x) => sameSpot(x, sel, sel.verse));
    const old = i >= 0 ? items[i] : null;
    if (!text) {
      if (!old) return;
      items.splice(i, 1);
      surf.showPending(sel, '   ', null); // (covers the word taken away until the music is drawn again)
    } else {
      if (old && old.text === text && !!old.joinNext === join && (old.color || null) === colour) return;
      const map = (song.staffMap || [])[sel.g] || {};
      const it = { ...(old || {}), mi: sel.mi, q: sel.q, g: sel.g, verse: sel.verse, part: map.part, staff: map.staff, text, joinNext: join, color: colour };
      if (old) items[i] = it; else items.push(it);
      surf.showPending(sel, text, colour);
    }
    change(items);
    // a word over silence can be nudged onto the beat's rhythm when it's written out: follow it there
    if (text && !(song.lyricItems || []).some((x) => sameSpot(x, sel, sel.verse))) {
      const moved = song.lyricItems.find((x) => x.mi === sel.mi && x.g === sel.g && (x.verse || 1) === sel.verse && x.text === text && Math.abs(x.q - sel.q) < 0.5);
      if (moved) sel.q = moved.q;
    }
  }

  function change(items, fromFile) {
    history.push(copyItems());
    if (history.length > 300) history.shift();
    atFile = !!fromFile;
    song.applyLyrics(items);
    later(!!fromFile);
  }

  function undo() {
    if (!history.length) { P.app.showToast('Nothing to undo.', 2500); return; }
    song.applyLyrics(history.pop());
    atFile = false;
    later(true);
    if (sel) {
      const it = song.lyricItems.find((x) => sameSpot(x, sel, sel.verse));
      $('lyrInput').value = it ? it.text + (it.joinNext ? '-' : '') : '';
      colour = it ? it.color || null : pen;
      drawSwatches();
    }
  }

  async function resetToFile() {
    if (!confirm("Put back this song's original lyrics from its file? Your changes to the words and colours will be removed (Undo can still bring them back while the editor is open).")) return;
    hidePopover();
    try {
      const fresh = await P.Library.fileSong(libId);
      change((fresh.lyricItems || []).map((it) => ({ ...it })), true);
    } catch (e) {
      P.app.showToast("Couldn't read the song's file: " + e.message);
    }
  }

  // After a change: redraw the sheet once typing pauses, and save
  function later(soon) {
    dirty = true;
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(() => whenQuiet(soon), soon ? 300 : IDLE);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 500);
  }
  function flushSave() {
    clearTimeout(saveTimer);
    if (!song || !libId) return;
    P.Library.saveLyrics(libId, atFile ? null : song.lyricItems).catch((e) => console.warn('Saving lyrics failed', e));
  }
  function whenQuiet(soon) {
    const quiet = performance.now() - lastKeyAt;
    if (!soon && quiet < IDLE) { redrawTimer = setTimeout(() => whenQuiet(false), IDLE - quiet); return; }
    redraw();
  }
  async function redraw() {
    if (!dirty || !song || !surf) return;
    dirty = false;
    if (S.song !== song) return;
    if (onPage()) stripDirty = true;
    try {
      await surf.redraw();
    } catch (e) {
      console.warn('Redrawing the music failed', e);
    }
  }

  // ---------------------------------------------------------------- colours
  function drawSwatches() {
    const row = $('lyrColours');
    row.innerHTML = '';
    for (const { name, c } of COLOURS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lyr-swatch' + (c ? '' : ' plain') + ((colour || null) === c ? ' sel' : '');
      b.title = name + (c ? '' : ' colour');
      if (c) b.style.background = c;
      b.onmousedown = (e) => e.preventDefault(); // keep typing focus in the box
      b.onclick = () => pickColour(c);
      row.appendChild(b);
    }
    const custom = document.createElement('label');
    const isCustom = colour && !COLOURS.some((x) => x.c === colour);
    custom.className = 'lyr-swatch custom' + (isCustom ? ' sel' : '');
    custom.title = 'Any colour';
    if (isCustom) custom.style.background = colour;
    const inp = document.createElement('input');
    inp.type = 'color';
    inp.value = colour || '#e5383b';
    inp.oninput = () => pickColour(inp.value, true);
    inp.onchange = () => { pickColour(inp.value); $('lyrInput').focus(); };
    custom.appendChild(inp);
    row.appendChild(custom);
  }
  function pickColour(c, live) {
    colour = c;
    pen = c;
    if (!live) drawSwatches();
    if ($('lyrInput').value.trim()) commit(); // recolour the word right away
    if (!live) $('lyrInput').focus();
  }

  // ---------------------------------------------------------------- placing things on screen
  function placePopover() {
    const pop = $('lyrPop');
    if (pop.hidden || !sel) return;
    const n = surf.findNote(sel.mi, sel.q, sel.g);
    if (!n) return;
    const r = surf.noteRect(n);
    const w = surf.view();
    const pw = pop.offsetWidth || 300, ph = pop.offsetHeight || 120;
    let left = r.x - pw / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
    let top = Math.min(r.bottom + 46, window.innerHeight - ph - 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.setProperty('--arrow', r.x - left + 'px');
    const vis = r.x > w.left && r.x < w.right && r.bottom > w.top && r.top < w.bottom;
    pop.style.visibility = vis ? 'visible' : 'hidden';
    markNote($('lyrSel'), n, w);
  }
  function markNote(el, n, w) {
    if (!n) { el.hidden = true; return; }
    const r = surf.noteRect(n);
    w = w || surf.view();
    if (r.x < w.left || r.x > w.right || r.bottom < w.top || r.top > w.bottom) { el.hidden = true; return; }
    el.hidden = false;
    const half = n.rest ? 9 : 13; // spots over silence sit closer together
    el.classList.toggle('rest', !!n.rest);
    el.style.left = r.x - half + 'px';
    el.style.width = 2 * half + 'px';
    el.style.top = Math.max(w.top, r.top - 26) + 'px';
    el.style.height = Math.min(w.bottom, r.bottom + 26) - Math.max(w.top, r.top - 26) + 'px';
  }

  // the Edit lyrics button sits at the left of the lyrics bar (or just above the keyboard with the lyrics turned off)
  function placeButton() {
    const btn = $('lyrEditBtn');
    const show = canEdit() && S.instrument !== 'guitar' && !P.ScorePage.open;
    if (btn.hidden === show) btn.hidden = !show;
    if (!show) return;
    const g = P.Renderer.geometry;
    if (!g) return;
    const h = 26;
    const barH = g.H - g.barTop;
    const top = barH > 0 ? g.barTop + (barH - h) / 2 : g.kbTop - h - 10;
    btn.style.top = Math.round(top) + 'px';
    const dock = $('lyrDock');
    if (!dock.hidden) dock.style.top = Math.round(g.kbTop - dock.offsetHeight - 12) + 'px';
  }

  function tick() {
    if (S) {
      placeButton();
      if (open && S.song !== song) { // another song was opened
        hidePopover();
        open = false;
        S.lyricEditing = false;
        document.body.classList.remove('lyr-editing', 'lyr-on-page');
        $('lyrDock').hidden = true;
        $('lyrEditBtn').classList.remove('on');
        $('spLyrics').classList.remove('on');
        $('lyrHover').hidden = true;
        surf = null;
      }
      // the score page was closed (or opened over the strip being edited)
      if (open && (onPage() ? !P.ScorePage.open : P.ScorePage.open)) closeEditor();
      const pb = $('spLyrics'), pageShow = canEdit() && P.ScorePage.editable;
      if (pb.hidden === pageShow) pb.hidden = !pageShow;
      if (open) placePopover();
    }
    requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    S = P.app.state;
    $('lyrEditBtn').onclick = () => (open ? closeEditor() : openEditor());
    $('lyrDone').onclick = () => closeEditor();
    $('lyrUndo').onclick = () => undo();
    $('lyrReset').onclick = () => resetToFile();

    // closing Karambit: the word in the box, and anything not saved yet, saved now
    window.addEventListener('beforeunload', () => { if (open) commit(); flushSave(); });

    const input = $('lyrInput');
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // letters typed here mustn't play notes or trigger shortcuts
      lastKeyAt = performance.now();
      const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
      if (e.key === ' ' && !e.ctrlKey) { e.preventDefault(); step(1); }
      else if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); input.setRangeText(' ', input.selectionStart, input.selectionEnd, 'end'); }
      else if (e.key === '-' && atEnd && input.value.trim()) { e.preventDefault(); input.value = input.value.replace(/-+$/, '') + '-'; step(1); }
      else if (e.key === 'Tab') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Enter') { e.preventDefault(); commit(); hidePopover(); }
      else if (e.key === 'Escape') { e.preventDefault(); hidePopover(); }
      else if (e.key === 'Backspace' && !input.value) { e.preventDefault(); step(-1); }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());

    // Clicking notes, scrolling the strip with the wheel or by dragging
    const wrap = $('sheetWrap');
    const pxPerSec = () => {
      const a = P.Sheet.scrollAt(S.time - 0.5), b = P.Sheet.scrollAt(S.time + 0.5);
      return a != null && b != null && b - a > 5 ? (b - a) * P.Sheet.scale : 120;
    };
    wrap.addEventListener('pointermove', (e) => {
      if (!open || onPage()) return;
      if (drag) {
        const dx = e.clientX - drag.x;
        if (Math.abs(dx) > 5) drag.moved = true;
        if (drag.moved) { P.app.seekTo(clampTime(drag.t - dx / drag.pps)); $('lyrHover').hidden = true; return; }
      }
      markNote($('lyrHover'), strip.noteAt(e.clientX, e.clientY));
    });
    wrap.addEventListener('pointerleave', () => ($('lyrHover').hidden = true));
    wrap.addEventListener('pointerdown', (e) => {
      if (!open || onPage() || e.button !== 0) return;
      drag = { x: e.clientX, t: S.time, pps: pxPerSec(), moved: false };
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointerup', (e) => {
      if (!open || onPage() || !drag) return;
      const moved = drag.moved;
      drag = null;
      if (moved) return;
      const n = strip.noteAt(e.clientX, e.clientY);
      if (n) select(n);
      else { commit(); hidePopover(); }
    });
    wrap.addEventListener('wheel', (e) => {
      if (!open || onPage()) return;
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      P.app.seekTo(clampTime(S.time + d / pxPerSec()));
    }, { passive: false });

    // ...and on the score page: click a note (the page scrolls as usual)
    const pg = $('spWrap');
    pg.addEventListener('pointermove', (e) => { if (open && onPage()) markNote($('lyrHover'), surf.noteAt(e.clientX, e.clientY)); });
    pg.addEventListener('pointerleave', () => ($('lyrHover').hidden = true));
    pg.addEventListener('click', (e) => {
      if (!open || !onPage()) return;
      const n = surf.noteAt(e.clientX, e.clientY);
      if (n) select(n);
      else { commit(); hidePopover(); }
    });
    $('scorePage').addEventListener('scroll', () => { if (open && onPage()) $('lyrHover').hidden = true; }, { passive: true });
    $('spLyrics').onclick = () => { $('spLyrics').blur(); if (open && onPage()) closeEditor(); else openEditor(true); };

    window.addEventListener('keydown', (e) => {
      if (!open || e.target === input) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); e.stopImmediatePropagation(); undo(); }
      else if (e.code === 'Escape') { e.preventDefault(); closeEditor(); }
    }, true);

    requestAnimationFrame(tick);
  }

  P.LyricsEditor = { wire, get open() { return open; }, close: closeEditor };
})();
