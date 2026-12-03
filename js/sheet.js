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
    async load(el, song) {
      container = el;
      ready = false;
      el.innerHTML = '';
      el.style.transform = '';
      measures = song.measures || [];
      if (!song.xml || !window.opensheetmusicdisplay) return false;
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
      });
      await osmd.load(song.xml);
      osmd.zoom = 0.75;
      osmd.render();
      buildIndex();
      ready = true;
      return true;
    },
    // Slide the score so song time `t` lines up with the playhead (at `playheadX` px from the strip's left).
    update(t, playheadX) {
      if (!ready || !measures.length) return;
      let lo = 0, hi = measures.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (measures[mid].start <= t) lo = mid; else hi = mid - 1;
      }
      const m = measures[lo];
      const tt = Math.max(m.start, Math.min(t, m.end));
      const q = m.end > m.start ? ((tt - m.start) / (m.end - m.start)) * m.lenQ : 0;
      const x = xFor(m.index, q, m.lenQ);
      if (x == null) return;
      container.style.transform = `translateX(${Math.round(playheadX - x)}px)`;
    },
  };
})();
