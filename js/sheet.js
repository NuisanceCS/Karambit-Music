// The sheet-music strip: renders the score on one long line with OpenSheetMusicDisplay
// and slides it so the moment being played sits under the playhead.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const UNIT = 10; // OSMD units -> pixels
  let osmd = null;
  let container = null;
  let index = []; // per written measure: [{q, x}] sorted by q (q = quarter notes into the measure)
  let measures = []; // song.measures: placed measures in playing order
  let ready = false;
  let song = null;
  let notes = []; // places words can go, for the lyrics editor: {mi, g, q, x, top, bottom, rest}
                  // (every note, plus each eighth of silence on a staff, marked rest: true)
  let staffBands = []; // per staff: {top, bottom} in score pixels
  let scale = 1; // how big the score is drawn (the strip can be resized): 1 = as rendered
  let gmap = null; // with staves left out (parts turned off): drawn staff -> its place in song.staffMap

  // Where each note is, for clicking on notes in the lyrics editor; and spots along rests, for words
  // sung over silence (every eighth note where nothing sounds on that staff)
  function buildNotes() {
    notes = [];
    staffBands = [];
    const z = osmd.zoom * UNIT;
    const qOf = (se) => Math.round(se.relInMeasureTimestamp.RealValue * 4 * 1e4) / 1e4;
    const midX = (se) => { const ps = se.PositionAndShape; return (ps.AbsolutePosition.x + (ps.BorderLeft + ps.BorderRight) / 2) * z; };
    osmd.GraphicSheet.MeasureList.forEach((staves, mi) => {
      staves.forEach((gm, gv) => {
        if (!gm) return;
        const g = gmap ? gmap[gv] : gv;
        const top = gm.PositionAndShape.AbsolutePosition.y * z;
        const bottom = top + 4 * z; // five staff lines span four units
        if (!staffBands[g]) staffBands[g] = { top, bottom };
        const lenQ = gm.parentSourceMeasure ? gm.parentSourceMeasure.Duration.RealValue * 4 : 4;
        const sounding = []; // [from, to) in quarters
        const rests = [];
        for (const se of gm.staffEntries) {
          const q = qOf(se);
          const all = se.graphicalVoiceEntries.flatMap((v) => v.notes.map((n) => n.sourceNote).filter(Boolean));
          const played = all.filter((n) => !n.isRest());
          if (played.length) {
            notes.push({ mi, g, q, x: midX(se), top, bottom });
            sounding.push([q, q + Math.max(...played.map((n) => n.Length.RealValue * 4))]);
          } else if (all.length) {
            rests.push({ q, len: Math.max(...all.map((n) => n.Length.RealValue * 4)), x: midX(se) });
          }
        }
        if (!rests.length) return;
        // where things are across the bar (all staves), to place spots inside a long rest
        const ps = gm.PositionAndShape;
        const x0 = (ps.AbsolutePosition.x + (gm.beginInstructionsWidth || 0)) * z + 12;
        const x1 = (ps.AbsolutePosition.x + ps.Size.width) * z - 12;
        const quiet = (q) => !sounding.some(([a, b]) => q > a - 1e-6 && q < b - 1e-6);
        const here = notes.filter((n) => n.mi === mi && n.g === g);
        const taken = new Set(here.map((n) => n.q));
        const spots = [];
        for (const r of rests) {
          const end = Math.min(lenQ, r.q + r.len);
          const whole = r.q < 1e-6 && end > lenQ - 1e-6; // a whole-bar rest is drawn in the middle
          for (let q = r.q; q < end - 1e-6; q = Math.floor(q * 2 + 1e-6) / 2 + 0.5) {
            const qq = Math.round(q * 1e4) / 1e4;
            if (taken.has(qq) || !quiet(qq)) continue;
            taken.add(qq);
            let x;
            if (whole && index[mi].pts.length < 2) x = x0 + (qq / lenQ) * (x1 - x0); // nothing else in the bar to go by
            else if (qq === r.q && !whole) x = r.x;
            else x = xFor(mi, qq, lenQ);
            spots.push({ mi, g, q: qq, x, top, bottom, rest: true, rank: qq === r.q ? 0 : Number.isInteger(qq) ? 1 : 2 });
          }
        }
        // Silent bars are drawn narrow: offer only spots far enough apart to click (rest starts, then beats,
        // then half beats). The rest can still be reached by stepping with Space or Tab.
        const kept = here.map((n) => n.x);
        spots.sort((a, b) => a.rank - b.rank || a.q - b.q);
        for (const sp of spots) {
          if (kept.some((x) => Math.abs(x - sp.x) < 14)) sp.hidden = true;
          else kept.push(sp.x);
          delete sp.rank;
          notes.push(sp);
        }
      });
    });
    notes.sort((a, b) => a.g - b.g || a.mi - b.mi || a.q - b.q);
  }

  // Lyrics given a colour in the editor: colour their text in the drawn score
  function colourLyrics() {
    const items = (song && song.lyricItems) || [];
    const colours = new Map();
    for (const it of items) if (it.color) colours.set(`${it.mi}:${Math.round(it.q * 96)}:${it.g}:${it.verse || 1}`, it.color);
    if (!colours.size) return;
    osmd.GraphicSheet.MeasureList.forEach((staves, mi) => {
      staves.forEach((gm, gv) => {
        if (!gm) return;
        const g = gmap ? gmap[gv] : gv;
        for (const se of gm.staffEntries) {
          const q = se.relInMeasureTimestamp.RealValue * 4;
          for (const gle of se.LyricsEntries || []) {
            const verse = parseInt(gle.LyricsEntry && gle.LyricsEntry.VerseNumber, 10) || 1;
            const c = colours.get(`${mi}:${Math.round(q * 96)}:${g}:${verse}`);
            const node = gle.GraphicalLabel && gle.GraphicalLabel.SVGNode;
            if (!c || !node) continue;
            for (const t of node.querySelectorAll('text')) { t.setAttribute('fill', c); t.style.fill = c; t.style.fontWeight = '700'; }
          }
        }
      });
    });
  }

  function buildIndex() {
    index = [];
    const list = osmd.GraphicSheet.MeasureList;
    const z = osmd.zoom * UNIT;
    list.forEach((staves, mi) => {
      const pts = [];
      let startX = null, endX = null;
      for (const gm of staves) {
        if (!gm) continue;
        const ps = gm.PositionAndShape;
        const x0 = ps.AbsolutePosition.x * z;
        if (startX == null) {
          startX = x0 + (gm.beginInstructionsWidth || 0) * z;
          endX = x0 + ps.Size.width * z;
        }
        for (const se of gm.staffEntries) {
          pts.push({ q: se.relInMeasureTimestamp.RealValue * 4, x: se.PositionAndShape.AbsolutePosition.x * z });
        }
      }
      pts.sort((a, b) => a.q - b.q || a.x - b.x);
      const clean = [];
      for (const p of pts) if (!clean.length || p.q > clean[clean.length - 1].q + 1e-6) clean.push(p);
      if (!clean.length || clean[0].q > 0) clean.unshift({ q: 0, x: startX == null ? 0 : startX });
      index[mi] = { pts: clean, endX: endX == null ? clean[clean.length - 1].x + 40 : endX };
    });
  }

  let runs = []; // per placed measure: which stretch of bars-in-written-order it belongs to

  function measureIndexAt(t) {
    let lo = 0, hi = measures.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (measures[mid].start <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  // Even speed through placed measure i: from its first beat to the next bar's first beat
  function linX(i, t) {
    const m = measures[i];
    const a = index[m.index];
    if (!a) return 0;
    const x0 = a.pts[0].x;
    const next = measures[i + 1];
    const x1 = next && runs[i + 1] === runs[i] && index[next.index] ? index[next.index].pts[0].x : a.endX;
    // before the first bar (the count-in) the line runs on backwards at the first bar's speed, so the music slides in
    const f = m.end > m.start ? Math.max(i ? 0 : -Infinity, Math.min(1, (t - m.start) / (m.end - m.start))) : 0;
    return x0 + f * (x1 - x0);
  }

  function xFor(mIdx, q, lenQ) {
    const m = index[mIdx];
    if (!m) return null;
    const pts = m.pts;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (q >= pts[i].q) {
        const next = pts[i + 1] || { q: lenQ, x: m.endX };
        const span = next.q - pts[i].q;
        const f = span > 0 ? Math.min(1, (q - pts[i].q) / span) : 0;
        return pts[i].x + f * (next.x - pts[i].x);
      }
    }
    return pts[0].x;
  }

  P.Sheet = {
    get ready() { return ready; },
    async load(el, songIn) {
      container = el;
      ready = false;
      el.innerHTML = '';
      el.style.transform = '';
      measures = songIn.measures || [];
      song = songIn;
      if (!song.xml || !window.opensheetmusicdisplay) return false;
      // the parts turned off are left out (P.sheetView, app.js): { xml, staves: the staves kept }
      const view = P.sheetView ? P.sheetView(song) : null;
      gmap = view ? view.staves : null;
      osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(el, {
        autoResize: false,
        backend: 'svg',
        drawTitle: false,
        drawSubtitle: false,
        drawComposer: false,
        drawLyricist: false,
        drawCredits: false,
        drawPartNames: false,
        drawPartAbbreviations: false,
        drawMeasureNumbers: true,
        renderSingleHorizontalStaffline: true,
        disableCursor: true,
        autoGenerateMultipleRestMeasuresFromRestMeasures: false,
      });
      await osmd.load(view ? view.xml : song.xml);
      osmd.zoom = 0.75;
      // OSMD starts a second row once the line passes 32767 px (a canvas limit); the SVG has no such
      // limit, and the strip needs one row, so long pieces stay on one line
      osmd.EngravingRules.SheetMaximumWidth = 1e7;
      // every bar drawn as its own bar: OSMD would fold a run of empty bars into one multi-bar rest, and the
      // folded bars have no place on the line to scroll to (the strip slid back to the start there)
      osmd.EngravingRules.RenderMultipleRestMeasures = false;
      osmd.EngravingRules.AutoGenerateMultipleRestMeasuresFromRestMeasures = false;
      osmd.render();
      buildIndex();
      buildNotes();
      colourLyrics();
      runs = [];
      measures.forEach((m, i) => runs.push(i && m.index === measures[i - 1].index + 1 ? runs[i - 1] : i));
      ready = true;
      return true;
    },
    // Where song time `t` is on the score, in the score's own pixels (null if there's no score).
    // Exact: it follows the notes, so it speeds up and slows down with them.
    xAt(t) {
      if (!ready || !measures.length) return null;
      if (t < measures[0].start) return this.xAt(measures[0].start) + linX(0, t) - linX(0, measures[0].start); // the count-in
      const m = measures[measureIndexAt(t)];
      const tt = Math.max(m.start, Math.min(t, m.end));
      const q = m.end > m.start ? ((tt - m.start) / (m.end - m.start)) * m.lenQ : 0;
      return xFor(m.index, q, m.lenQ);
    },
    // A steadier position for scrolling: even speed through each bar, with the change of speed
    // between bars blended over about a second. Repeats still jump back, as they must.
    scrollAt(t) {
      if (!ready || !measures.length) return null;
      const i0 = measureIndexAt(t);
      const run = runs[i0];
      const N = 8, W = 0.6; // samples each side, seconds each side
      let sum = 0, wsum = 0;
      for (let k = -N; k <= N; k++) {
        const tk = t + (k / N) * W;
        let i = measureIndexAt(tk);
        // stay inside this stretch of bars played in written order
        if (runs[i] !== run) continue;
        const w = N + 1 - Math.abs(k); // triangle weights
        sum += w * linX(i, tk);
        wsum += w;
      }
      return wsum ? sum / wsum : linX(i0, t);
    },
    // Slide the score smoothly so song time `t` sits near the playhead (at `playheadX` px from the
    // strip's left), and move the playhead line itself the small distance to the exact note.
    update(t, playheadX, line) {
      const x = this.xAt(t);
      if (x == null) return;
      const sx = this.scrollAt(t);
      container.style.transform = `translateX(${(playheadX - sx * scale).toFixed(1)}px) scale(${scale})`;
      if (line) line.style.transform = `translateX(${((x - sx) * scale).toFixed(1)}px)`;
    },
    // Drawing size: the strip can be made bigger or smaller by dragging its bottom edge
    get scale() { return scale; },
    setScale(s) { scale = s > 0 ? s : 1; },
    // Height of the drawn score at its normal size, in pixels (0 if nothing is drawn)
    get naturalHeight() {
      const svg = ready && container && container.querySelector('svg');
      return svg ? parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height / scale : 0;
    },
    // ---- for the lyrics editor
    get notes() { return notes; },
    get staffBands() { return staffBands; },
    get container() { return container; },
    // The note under a point on screen (nearest one on the nearest staff), or null
    noteAt(clientX, clientY) {
      if (!ready || !notes.length) return null;
      const r = container.getBoundingClientRect();
      const x = (clientX - r.left) / scale, y = (clientY - r.top) / scale;
      let g = -1, best = Infinity;
      staffBands.forEach((b, k) => {
        if (!b) return;
        const d = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
        if (d < best) { best = d; g = k; }
      });
      if (g < 0 || best > 60) return null;
      let hit = null, dx = 36;
      for (const n of notes) {
        if (n.g !== g || n.hidden) continue;
        const d = Math.abs(n.x - x);
        if (d < dx) { dx = d; hit = n; }
      }
      return hit;
    },
    // The same note in the current drawing (after a redraw), by bar, beat and staff
    findNote(mi, q, g) {
      return notes.find((n) => n.mi === mi && n.g === g && Math.abs(n.q - q) < 1e-3) || null;
    },
    // The note after (step 1) or before (step -1) this one on the same staff
    // (rest spots are only stepped through from a rest spot, so typing a line of words skips the silences)
    stepNote(n, step) {
      const list = notes.filter((m) => m.g === n.g && (n.rest || !m.rest || (m.mi === n.mi && Math.abs(m.q - n.q) < 1e-3)));
      const i = list.findIndex((m) => m.mi === n.mi && Math.abs(m.q - n.q) < 1e-3);
      return i < 0 ? null : list[i + step] || null;
    },
    // A note's box on screen
    noteRect(n) {
      const r = container.getBoundingClientRect();
      return { x: r.left + n.x * scale, top: r.top + n.top * scale, bottom: r.top + n.bottom * scale };
    },

    // The rendered score as a standalone SVG, plus the box its ink occupies (for drawing it into video frames).
    snapshot() {
      if (!ready || !container) return null;
      const svg = container.querySelector('svg');
      if (!svg) return null;
      const box = svg.getBBox();
      const clone = svg.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const width = parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
      const height = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
      return { markup: new XMLSerializer().serializeToString(clone), width, height, box: { x: box.x, y: box.y, width: box.width, height: box.height } };
    },
  };
})();
