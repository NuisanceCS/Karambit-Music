// The whole song on one page (Score button): a tab or sheet music drawn by alphaTab (lib/alphaTab.min.js,
// MPL-2.0; its "alphaTab.net" credit stays in the drawing), each line in its own box. Click anywhere to play from
// there; a cursor follows the song. Chord sheets show as a chord chart instead.
// Also P.AtStrip: the same tab drawn in one long line for the strip above the fretboard, with all its markings.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const AT = () => window.alphaTab;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ---------------------------------------------------------------- what can be drawn
  // The file behind the open song: a Guitar Pro file, or MusicXML (imported, or written from a MIDI file)
  function sourceOf(S) {
    const b = S.baseSong;
    if (!b) return null;
    if (b.chordOnly) return { kind: 'chords' };
    if (!b.measures || !b.measures.length) return null;
    // a guitar part on the piano: the piano version written from its notes (a grand staff)
    const gtrPart = b.gp && (b.gp.parts.find((p) => p.index === b.gp.part) || {}).stringed !== false;
    if (b.source && b.source.kind === 'gp' && S.instrument === 'piano' && gtrPart && b.xml)
      return { kind: 'score', bytes: new TextEncoder().encode(b.xml), tracks: null, key: (S.songKey || b.title) + ':gpxml' + b.gp.part };
    if (b.source && b.source.kind === 'gp') return { kind: 'score', bytes: b.source.bytes, tracks: [b.gp.part], key: (S.songKey || b.title) + ':gp' + b.gp.part };
    if (b.xml) return { kind: 'score', bytes: new TextEncoder().encode(b.xml), tracks: null, key: (S.songKey || b.title) + ':xml' + b.xml.length };
    return null;
  }
  // The tracks to draw: the chosen Guitar Pro part; for MusicXML on the guitar its tab parts, on the piano every part
  function tracksFor(score, src, guitar) {
    if (src.tracks) return src.tracks;
    const all = score.tracks.map((t) => t.index);
    if (!guitar) return all;
    const tab = score.tracks.filter((t) => !t.isPercussion && t.staves.some((st) => st.isStringed && st.tuning.length >= 4)).map((t) => t.index);
    return tab.length ? tab : all;
  }

  // ---------------------------------------------------------------- one alphaTab drawing, and where song time is on it
  class AtScore {
    // host: an element to draw in. o: { horizontal, dark, profile ('tab' | 'scoretab' | 'score'), scale, onReady, onError }
    constructor(host, o) {
      this.host = host;
      this.o = o;
      this.api = null;
      this.bars = new Map(); // written bar index -> { x, w, y, h, sys, beats: [{ tick, x }], dur }
      this.systems = [];
      this.ready = false;
      this.key = '';
    }
    destroy() {
      if (this.api) { try { this.api.destroy(); } catch (e) { /* already gone */ } }
      this.api = null;
      this.host.innerHTML = '';
      this.ready = false;
      this.key = '';
    }
    settings() {
      const at = AT(), o = this.o;
      const st = new at.Settings();
      st.core.fontDirectory = 'lib/font/';
      st.core.useWorkers = false;
      st.core.enableLazyLoading = false;
      st.core.engine = 'svg';
      st.core.logLevel = at.LogLevel.Error;
      st.player.enablePlayer = false;
      st.player.enableCursor = false;
      st.display.layoutMode = o.horizontal ? at.LayoutMode.Horizontal : at.LayoutMode.Page;
      st.display.staveProfile = { tab: at.StaveProfile.Tab, scoretab: at.StaveProfile.ScoreTab, score: at.StaveProfile.Score }[o.profile] ?? at.StaveProfile.Default;
      st.display.scale = o.scale || 1;
      st.notation.rhythmMode = at.TabRhythmMode.ShowWithBars; // stems and beams under the tab numbers
      if (o.horizontal) {
        st.display.padding = [8, 6, 8, 2];
        for (const k of ['ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic', 'ScoreWordsAndMusic', 'ScoreCopyright', 'GuitarTuning', 'TrackNames', 'ChordDiagrams']) {
          st.notation.elements.set(at.NotationElement[k], false);
        }
      } else {
        st.display.padding = [26, 30, 26, 30];
        st.display.systemPaddingTop = 18;
        st.display.systemPaddingBottom = 44; // room between the boxes
        st.notation.elements.set(at.NotationElement.ChordDiagrams, false);
      }
      if (o.dark) {
        const C = (h) => at.model.Color.fromJson(h);
        const r = st.display.resources;
        r.mainGlyphColor = C('#e8eaf0');
        r.secondaryGlyphColor = C('#9aa1b2');
        r.scoreInfoColor = C('#e8eaf0');
        r.staffLineColor = C('#596073');
        r.barSeparatorColor = C('#6b7282');
        r.barNumberColor = C('#7d8496');
      }
      return st;
    }
    // Draw the song's file. Resolves true when drawn, false if it can't be.
    load(src, guitar) {
      return new Promise((resolve) => {
        const at = AT();
        if (!at || !src || src.kind !== 'score') { resolve(false); return; }
        this.destroy();
        let score;
        try { score = at.importer.ScoreLoader.loadScoreFromBytes(src.bytes, new at.Settings()); } catch (err) { console.warn('alphaTab could not read the score', err); resolve(false); return; }
        const api = new at.AlphaTabApi(this.host, this.settings());
        this.api = api;
        let done = false;
        api.postRenderFinished.on(() => {
          if (this.api !== api) return;
          this.collect();
          this.ready = true;
          if (this.o.onReady) this.o.onReady(this);
          if (!done) { done = true; resolve(true); }
        });
        api.error.on((err) => {
          console.warn('alphaTab could not draw the score', err);
          if (!done) { done = true; this.destroy(); resolve(false); }
        });
        this.key = src.key + (guitar ? ':g' : ':p') + ':' + this.o.profile;
        api.renderScore(score, tracksFor(score, src, guitar));
      });
    }
    // Where every bar and beat landed
    collect() {
      const api = this.api, bl = api.boundsLookup;
      this.bars.clear();
      this.systems = [];
      if (!bl) return;
      const mbs = api.score.masterBars;
      for (const sys of bl.staffSystems) {
        const sb = sys.realBounds;
        this.systems.push({ x: sb.x, y: sb.y, w: sb.w, h: sb.h });
        for (const mb of sys.bars) {
          const beats = [];
          for (const bb of mb.bars) for (const b of bb.beats) beats.push({ tick: b.beat.playbackStart, x: b.onNotesX || b.visualBounds.x + b.visualBounds.w / 2 });
          beats.sort((a, b) => a.tick - b.tick || a.x - b.x);
          const clean = [];
          for (const b of beats) if (!clean.length || b.tick > clean[clean.length - 1].tick) clean.push(b);
          const r = mb.realBounds;
          const m = mbs[mb.index];
          this.bars.set(mb.index, { x: r.x, w: r.w, y: sb.y, h: sb.h, sys: this.systems.length - 1, beats: clean, dur: m ? m.calculateDuration() : 3840 });
        }
      }
    }
    // The drawing's own box (bounds are measured from it)
    surface() { return this.host.querySelector('.at-surface') || this.host; }
    // Where song time t is: { x, y, h, mi } in drawing coordinates
    posAt(measures, t) {
      if (!this.ready || !measures || !measures.length) return null;
      let lo = 0, hi = measures.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measures[mid].start <= t) lo = mid; else hi = mid - 1; }
      const m = measures[lo], bar = this.bars.get(m.index);
      if (!bar) return null;
      const f = m.end > m.start ? Math.max(0, Math.min(1, (t - m.start) / (m.end - m.start))) : 0;
      const tick = f * bar.dur;
      const bs = bar.beats;
      let x;
      if (!bs.length) x = bar.x + f * bar.w;
      else if (tick < bs[0].tick) x = bar.x + (bs[0].x - bar.x) * (bs[0].tick > 0 ? tick / bs[0].tick : 1);
      else {
        let k = 0;
        while (k + 1 < bs.length && bs[k + 1].tick <= tick) k++;
        const a = bs[k], b = bs[k + 1] || { tick: bar.dur, x: bar.x + bar.w - 6 };
        x = a.x + (b.tick > a.tick ? (tick - a.tick) / (b.tick - a.tick) : 0) * (b.x - a.x);
      }
      return { x, y: bar.y, h: bar.h, mi: m.index, at: lo, bar };
    }
    // The song time at a point clicked on the drawing (the next time that bar is played, from time `now`)
    timeAt(measures, x, y, now) {
      if (!this.ready || !measures || !measures.length) return null;
      let hit = null, best = Infinity;
      for (const [mi, b] of this.bars) {
        const dy = y < b.y ? b.y - y : y > b.y + b.h ? y - (b.y + b.h) : 0;
        const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - (b.x + b.w) : 0;
        const d = dy * 4 + dx;
        if (d < best) { best = d; hit = [mi, b]; }
      }
      if (!hit || best > 80) return null;
      const [mi, bar] = hit;
      const bs = bar.beats;
      let tick = 0;
      if (bs.length) {
        // the beat at or just before the click
        let k = -1;
        for (let i = 0; i < bs.length; i++) if (bs[i].x <= x + 6) k = i;
        tick = k < 0 ? 0 : bs[k].tick;
      }
      // which time the bar is played: the one playing now, else the next one, else the first
      const occ = [];
      measures.forEach((m, i) => { if (m.index === mi) occ.push(i); });
      if (!occ.length) return null;
      let i = occ.find((k) => measures[k].start <= now + 1e-3 && now < measures[k].end);
      if (i == null) i = occ.find((k) => measures[k].start >= now);
      if (i == null) i = occ[0];
      const m = measures[i];
      return m.start + (bar.dur ? tick / bar.dur : 0) * (m.end - m.start);
    }
  }

  // ---------------------------------------------------------------- the score page
  let page = null; // AtScore
  let open = false, building = false, lastScrollByUser = 0, lastAutoY = null;
  const S = () => P.app.state;
  const profile = () => (S().instrument === 'guitar' ? (S().opts.scoreNotes ? 'scoretab' : 'tab') : 'score');

  async function build() {
    const st = S();
    const src = sourceOf(st);
    $('spMsg').textContent = '';
    $('spChords').hidden = true;
    $('spWrap').hidden = true;
    $('spTabMode').hidden = !(st.instrument === 'guitar' && src && src.kind === 'score');
    for (const b of $('spTabMode').children) b.classList.toggle('on', (b.dataset.v === 'notes') === !!st.opts.scoreNotes);
    fillParts();
    if (!st.song) { $('spMsg').textContent = 'Open a song first.'; return; }
    if (!src) {
      $('spMsg').textContent = st.instrument === 'guitar'
        ? "This song has no tab or sheet music to show (a MIDI file is played from its notes). The tab strip above the fretboard still follows it."
        : "This song has no sheet music to show.";
      return;
    }
    if (src.kind === 'chords') { buildChords(); return; }
    const key = src.key + (st.instrument === 'guitar' ? ':g' : ':p') + ':' + profile();
    if (page && page.ready && page.key === key) { $('spWrap').hidden = false; placeBoxes(); return; }
    building = true;
    $('spMsg').textContent = 'Drawing the ' + (st.instrument === 'guitar' ? 'tab' : 'sheet music') + '…';
    $('spWrap').hidden = false;
    if (!page) page = new AtScore($('spScore'), { dark: true, profile: profile(), scale: st.opts.scoreZoom || 1, onReady: () => placeBoxes() });
    page.o.profile = profile();
    page.o.scale = st.opts.scoreZoom || 1;
    const ok = await page.load(src, st.instrument === 'guitar');
    building = false;
    if (!ok) { $('spWrap').hidden = true; $('spMsg').textContent = "This score couldn't be drawn, but you can still play it from the practice screen."; return; }
    $('spMsg').textContent = '';
    placeBoxes();
    lastAutoY = null;
    frame(true);
  }

  // A box behind each line of music
  function placeBoxes() {
    if (!page || !page.ready) return;
    const off = offset(), sys = page.systems;
    // all boxes as wide as the widest line; each stops short of the next line's box
    const left = Math.min(...sys.map((s) => s.x)), right = Math.max(...sys.map((s) => s.x + s.w));
    // the first box also takes in a label just above the first line (the tuning), but not the title
    let firstTop = sys.length ? sys[0].y - 12 : 0;
    if (sys.length) {
      const sr = page.surface().getBoundingClientRect(), reach = 40 * (page.o.scale || 1);
      for (const t of page.surface().querySelectorAll('text')) {
        const r = t.getBoundingClientRect(), y = r.top - sr.top;
        if (r.height && y >= sys[0].y - reach && y - 8 < firstTop) firstTop = y - 8;
      }
    }
    $('spBoxes').innerHTML = sys.map((s, i) => {
      const top = i ? Math.max(s.y - 12, (sys[i - 1].y + sys[i - 1].h + s.y) / 2 + 5) : firstTop;
      const bottom = i + 1 < sys.length ? Math.min(s.y + s.h + 12, (s.y + s.h + sys[i + 1].y) / 2 - 5) : s.y + s.h + 12;
      return `<div class="sp-box" style="left:${left + off.x - 14}px;top:${top + off.y}px;width:${right - left + 28}px;height:${bottom - top}px"></div>`;
    }).join('');
  }
  // the drawing's position inside the page's wrapper
  function offset() {
    const w = $('spWrap').getBoundingClientRect(), s = page.surface().getBoundingClientRect();
    return { x: s.left - w.left, y: s.top - w.top };
  }

  // Each frame: the cursor and the bar being played; keep it in view
  function frame(jump) {
    if (!open) return;
    const st = S();
    if (!st.song) return;
    if (!$('spChords').hidden) { chordsFrame(jump); return; }
    if (!page || !page.ready || building) return;
    const measures = st.baseSong && st.baseSong.measures;
    const p = page.posAt(measures, st.time);
    const cur = $('spCursor'), hl = $('spBarHl');
    if (!p) { cur.hidden = true; hl.hidden = true; return; }
    const off = offset();
    cur.hidden = false; hl.hidden = false;
    cur.style.transform = `translate(${p.x + off.x - 1.5}px, ${p.y + off.y}px)`;
    cur.style.height = p.h + 'px';
    hl.style.transform = `translate(${p.bar.x + off.x}px, ${p.y + off.y}px)`;
    hl.style.width = p.bar.w + 'px';
    hl.style.height = p.h + 'px';
    // follow the music down the page (unless the reader has just scrolled away)
    const scroller = $('scorePage');
    if ((st.playing || jump) && performance.now() - lastScrollByUser > 2500 && p.y !== lastAutoY) {
      const top = p.y + off.y + $('spWrap').offsetTop;
      const view = scroller.clientHeight;
      const y = top - scroller.scrollTop;
      if (jump || y < 40 || y + p.h > view - 30) {
        lastAutoY = p.y;
        programmatic = true;
        scroller.scrollTo({ top: Math.max(0, top - view * 0.28), behavior: jump ? 'auto' : 'smooth' });
        setTimeout(() => { programmatic = false; }, 700);
      } else lastAutoY = p.y;
    }
  }
  let programmatic = false;

  function playFrom(t) {
    if (t == null || !isFinite(t)) return;
    const st = S();
    P.app.seekTo(Math.max(0, Math.min(t, st.song.duration)));
    lastScrollByUser = 0;
    if (!st.playing) { P.Synth.ensure(); P.app.togglePlay(); }
    frame(false);
  }

  // ---------------------------------------------------------------- chord sheets: a chord chart
  function buildChords() {
    const st = S(), b = st.baseSong;
    const list = (st.song.chordList && st.song.chordList.length ? st.song.chordList : b.chordList) || [];
    const lyr = b.lyrics || [], lines = b.lyricLines || [];
    const nice = (n) => (P.Guitar ? P.Guitar.nice(n) : n);
    const chip = (c, k) => `<b class="sc-ch" data-t="${c.time}" data-ci="${k}">${esc(nice(c.name))}</b>`;
    // lines of words, each chord placed over the syllable it lands on; chords between lines get rows of their own
    const used = new Set();
    const rows = [];
    lines.forEach((ln, li) => {
      const t0 = lyr[ln.from].t, t1 = li + 1 < lines.length ? lyr[lines[li + 1].from].t : Infinity;
      const before = [];
      list.forEach((c, k) => { if (!used.has(k) && c.time < t0 - 0.05 && (li === 0 || c.time >= lyr[lines[li - 1].from].t)) before.push(k); });
      if (before.length) rows.push({ kind: 'chords', ks: before });
      before.forEach((k) => used.add(k));
      const at = new Map(); // syllable index -> chord indexes
      list.forEach((c, k) => {
        if (used.has(k) || c.time < t0 - 0.05 || c.time >= t1 - 0.05) return;
        let si = ln.from;
        for (let i = ln.from; i <= ln.to; i++) if (lyr[i].t <= c.time + 0.05) si = i;
        if (!at.has(si)) at.set(si, []);
        at.get(si).push(k);
        used.add(k);
      });
      rows.push({ kind: 'words', ln, at });
    });
    const rest = list.map((c, k) => k).filter((k) => !used.has(k));
    if (rest.length) rows.push({ kind: 'chords', ks: rest });
    // sections: a new box where a chord starts a section
    const sectionOf = (row) => {
      const ks = row.kind === 'chords' ? row.ks : [...row.at.values()].flat();
      const k = ks.find((x) => list[x].section);
      return k != null ? list[k].section : null;
    };
    let html = '', open = false;
    for (const row of rows) {
      const sec = sectionOf(row);
      if (sec || !open) { if (open) html += '</div>'; html += `<div class="sc-box">${sec ? `<h4>${esc(sec)}</h4>` : ''}`; open = true; }
      if (row.kind === 'chords') {
        html += '<div class="sc-row sc-only">' + row.ks.map((k) => chip(list[k], k)).join('') + '</div>';
      } else {
        let line = '';
        for (let i = row.ln.from; i <= row.ln.to; i++) {
          const s = lyr[i], cs = row.at.get(i) || [];
          line += `<span class="sc-w${cs.length ? ' has' : ''}"><span class="sc-chs">${cs.map((k) => chip(list[k], k)).join('')}</span><span class="sc-syl" data-t="${s.t}" data-si="${i}">${esc(s.text)}</span></span>${s.joinNext ? '' : ' '}`;
        }
        html += `<div class="sc-row">${line}</div>`;
      }
    }
    if (open) html += '</div>';
    $('spChords').innerHTML = `<div class="sc-head"><h2>${esc(st.song.title || '')}</h2>${b.info && b.info.composer ? `<p>${esc(b.info.composer)}</p>` : ''}</div>` + (html || '<p class="hint">This chord sheet has no chords.</p>');
    $('spChords').hidden = false;
    chordsFrame(true);
  }
  let lastChord = -1, lastSyl = -1;
  function chordsFrame(jump) {
    const st = S(), b = st.baseSong;
    const list = (st.song.chordList && st.song.chordList.length ? st.song.chordList : b.chordList) || [];
    let ci = -1;
    for (let k = 0; k < list.length; k++) if (list[k].time <= st.time + 0.02) ci = k;
    const lyr = b.lyrics || [];
    let si = -1;
    for (let k = 0; k < lyr.length; k++) if (lyr[k].t <= st.time + 0.02) si = k;
    if (ci === lastChord && si === lastSyl && !jump) return;
    lastChord = ci; lastSyl = si;
    const box = $('spChords');
    box.querySelectorAll('.now').forEach((e) => e.classList.remove('now'));
    const ch = box.querySelector(`.sc-ch[data-ci="${ci}"]`);
    if (ch) ch.classList.add('now');
    const sy = box.querySelector(`.sc-syl[data-si="${si}"]`);
    if (sy) sy.classList.add('now');
    const el = ch || sy;
    if (el && (st.playing || jump) && performance.now() - lastScrollByUser > 2500) {
      const scroller = $('scorePage'), r = el.getBoundingClientRect(), v = scroller.getBoundingClientRect();
      if (jump || r.top < v.top + 40 || r.bottom > v.bottom - 40) {
        programmatic = true;
        scroller.scrollBy({ top: r.top - v.top - scroller.clientHeight * 0.3, behavior: jump ? 'auto' : 'smooth' });
        setTimeout(() => { programmatic = false; }, 700);
      }
    }
  }

  // ---------------------------------------------------------------- open, close, wiring
  function fillParts() {
    if (!P.app) return; // (still starting up)
    const st = S(), list = P.app.partList();
    const sel = $('spPart');
    sel.hidden = list.length < 2;
    if (sel.hidden) return;
    sel.innerHTML = list.map((p) => `<option value="${p.index}">${esc(p.label)}</option>`).join('');
    sel.value = String(st.baseSong.gp.part);
  }
  function show(on) {
    open = on;
    $('scorePage').classList.toggle('hidden', !on);
    $('scoreBtn').classList.toggle('on', on);
    if (on) {
      if (P.Theory && !$('theory').classList.contains('hidden')) $('theoryBtn').click();
      lastScrollByUser = 0;
      build();
    }
  }
  function zoom(d) {
    const st = S();
    st.opts.scoreZoom = Math.max(0.6, Math.min(1.8, Math.round(((st.opts.scoreZoom || 1) + d) * 10) / 10));
    P.app.saveOpts();
    $('spZoomOut').textContent = Math.round(st.opts.scoreZoom * 100) + '%';
    if (page) page.key = ''; // draw again at the new size
    build();
  }
  function wire() {
    $('scoreBtn').onclick = () => { $('scoreBtn').blur(); show(!open); };
    $('spClose').onclick = () => show(false);
    $('spZoomIn').onclick = () => zoom(0.1);
    $('spZoomDown').onclick = () => zoom(-0.1);
    $('spZoomOut').onclick = () => { S().opts.scoreZoom = 1.1; zoom(-0.1); };
    $('spZoomOut').textContent = Math.round((S().opts.scoreZoom || 1) * 100) + '%';
    $('spTabMode').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      S().opts.scoreNotes = b.dataset.v === 'notes';
      P.app.saveOpts();
      b.blur();
      build();
    };
    $('spPart').onchange = async () => { $('spPart').blur(); await P.app.setPart($('spPart').value); if (open) build(); };
    $('spPart').addEventListener('keydown', (e) => e.stopPropagation());
    $('spWrap').addEventListener('click', (e) => {
      if (!page || !page.ready) return;
      const s = page.surface().getBoundingClientRect();
      playFrom(page.timeAt(S().baseSong.measures, e.clientX - s.left, e.clientY - s.top, S().time));
    });
    $('spChords').addEventListener('click', (e) => {
      const el = e.target.closest('[data-t]');
      if (el) playFrom(+el.dataset.t);
    });
    $('scorePage').addEventListener('scroll', () => { if (!programmatic) lastScrollByUser = performance.now(); }, { passive: true });
    window.addEventListener('keydown', (e) => { if (open && e.code === 'Escape' && !e.defaultPrevented) { show(false); } });
    window.addEventListener('resize', () => { if (open) requestAnimationFrame(placeBoxes); });
  }

  P.ScorePage = {
    get open() { return open; },
    show, frame, fillParts,
    // a different song (or part) was opened
    songChanged() { lastChord = lastSyl = -1; if (open) build(); },
    sourceOf,
  };

  // ---------------------------------------------------------------- the tab strip above the fretboard
  let strip = null, stripKey = '';
  P.AtStrip = {
    // The file's own tab can be shown when the notes are where the file puts them (its tuning and capo)
    applies(st) {
      if (st.instrument !== 'guitar' || !st.gtr || st.gtr.view !== 'notes' || !st.baseSong || st.baseSong.chordOnly) return false;
      const src = sourceOf(st);
      if (!src || src.kind !== 'score' || !st.song.notes.some((n) => n.str)) return false;
      const g = st.baseSong.guitar || {};
      return P.Guitar.sameTuning(g.tuning || P.Guitar.TUNINGS[0].notes, st.gtr.tuning) && st.gtr.capo === (g.capo || 0);
    },
    get ready() { return !!(strip && strip.ready); },
    // Draw the song's tab in one line; resolves true if it's ready to show
    async load(st) {
      const host = $('atStrip');
      if (!this.applies(st)) { this.clear(); return false; }
      const src = sourceOf(st);
      const key = src.key + ':' + (st.baseSong.title || '') + ':' + st.baseSong.measures.length;
      if (strip && strip.ready && stripKey === key) return true;
      if (!strip) strip = new AtScore(host, { horizontal: true, profile: 'tab', scale: 1 });
      stripKey = key;
      const ok = await strip.load(src, true);
      if (!ok || stripKey !== key) { if (!ok) this.clear(); return ok && stripKey === key; }
      return true;
    },
    clear() { if (strip) strip.destroy(); stripKey = ''; },
    naturalHeight() {
      if (!strip || !strip.ready) return 0;
      const s = strip.surface();
      return Math.max(60, Math.ceil(s.offsetHeight || s.getBoundingClientRect().height));
    },
    // Scroll the line so song time sits under the playhead (at playX), drawn at `scale`
    // Where song time t is along the strip (its own pixels), for dragging it
    xAt(st, t) {
      const p = strip && strip.ready && st.baseSong && strip.posAt(st.baseSong.measures, t);
      return p ? p.x : null;
    },
    draw(st, playX, scale) {
      if (!strip || !strip.ready) return;
      const p = strip.posAt(st.baseSong.measures, st.time);
      if (!p) return;
      $('atStrip').style.transform = `translateX(${Math.round(playX - p.x * scale)}px) scale(${scale})`;
    },
  };

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
