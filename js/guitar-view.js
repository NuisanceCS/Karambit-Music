// Guitar screens, drawn on the same canvas as the piano view:
//   notes view  - notes fall onto a fretboard (the whole neck, or just the part the song uses)
//   chords view - the chord coming up as chord boxes, the strum pattern, and the shape on the fretboard
// Also the tab strip that takes the sheet music's place at the top (P.TabStrip).
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const FONT = '-apple-system, "Segoe UI", sans-serif';
  // one colour per string, string 1 (highest) first
  const SC = ['#ff7b7b', '#ffc24d', '#4f9dff', '#ff9a4d', '#3ddc84', '#b48cff', '#7fd6ff', '#f78fd0'];
  const FX = { good: '#3ddc84', bad: '#ff5c5c', heard: '#b48cff' };
  const VISIBLE_SECONDS = 3;
  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  let ctx, W, H, ui, txt, barH, inVideo;
  const glows = { screen: { map: new Map(), last: 0 }, video: { map: new Map(), last: 0 } };

  function roundRect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  const strColor = (str) => SC[(str - 1) % SC.length];

  // ---------------------------------------------------------------- the neck's geometry
  // Frets get a little narrower up the neck, like a real guitar (but not as much, so high frets stay readable).
  function geometry(S) {
    const g = S.gtr, tuning = g.tuning, nS = tuning.length;
    const fbH = Math.max(120 * ui, Math.min(240 * ui, (H - barH) * 0.3));
    const numH = 18 * ui;
    const top = H - barH - fbH;
    const boardTop = top + 8 * ui, boardBot = top + fbH - numH - 2 * ui;
    let lo = 0, hi = g.frets;
    if (S.opts.fit && S.song) {
      const fr = S.song.notes.map((n) => n.fret).filter((f) => f != null);
      if (fr.length) {
        const mx = Math.max(...fr), mn = Math.min(...fr.filter((f) => f > g.capo).concat([mx]));
        lo = fr.some((f) => f <= g.capo) || mn <= 2 ? 0 : mn - 1;
        hi = Math.min(g.frets, Math.max(mx + 1, lo + 6));
      }
    }
    const nutW = lo === 0 ? Math.max(36 * ui, Math.min(64 * ui, W * 0.045)) : 30 * ui;
    const cells = [];
    cells[lo] = { x: 0, w: nutW };
    let sum = 0;
    for (let f = lo + 1; f <= hi; f++) sum += Math.pow(0.968, f - lo - 1);
    let x = nutW;
    for (let f = lo + 1; f <= hi; f++) {
      const w = ((W - nutW) * Math.pow(0.968, f - lo - 1)) / sum;
      cells[f] = { x, w };
      x += w;
    }
    const pad = (boardBot - boardTop) / (nS * 2);
    const yOfStr = (str) => boardTop + pad + ((str - 1) * (boardBot - boardTop - pad * 2)) / Math.max(1, nS - 1);
    return { lo, hi, cells, nutW, top, fbH, boardTop, boardBot, numH, yOfStr, nS, tuning, capo: g.capo };
  }
  // where a fret's notes sit across the screen (frets below the window snap to its edge)
  const cellOf = (geo, f) => geo.cells[Math.max(geo.lo, Math.min(geo.hi, f))];
  const xOf = (geo, f) => { const c = cellOf(geo, f); return c.x + c.w / 2; };

  // ---------------------------------------------------------------- fretboard
  function drawBoard(geo) {
    const { top, fbH, boardTop, boardBot, cells, lo, hi, nutW, nS, tuning, capo } = geo;
    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, top, W, fbH);
    const wood = ctx.createLinearGradient(0, boardTop, 0, boardBot);
    wood.addColorStop(0, '#2a2119');
    wood.addColorStop(1, '#1c1611');
    ctx.fillStyle = wood;
    ctx.fillRect(nutW, boardTop, W - nutW, boardBot - boardTop);
    // inlays
    const mid = (boardTop + boardBot) / 2, r = Math.max(3, Math.min(7 * ui, (boardBot - boardTop) / 22));
    ctx.fillStyle = '#5c5142';
    for (let f = Math.max(lo, 1); f <= hi; f++) {
      const c = cells[f];
      const single = [3, 5, 7, 9, 15, 17, 19, 21].includes(f), dbl = f === 12 || f === 24;
      if (!single && !dbl) continue;
      const cx = c.x + c.w / 2;
      const ys = dbl ? [boardTop + (boardBot - boardTop) * 0.27, boardTop + (boardBot - boardTop) * 0.73] : [mid];
      for (const y of ys) { ctx.beginPath(); ctx.arc(cx, y, r, 0, Math.PI * 2); ctx.fill(); }
    }
    // frets below a capo are out of play
    if (capo > lo) {
      ctx.fillStyle = 'rgba(8,10,14,0.55)';
      const c = cells[Math.min(hi, capo)];
      ctx.fillRect(nutW, boardTop, c.x - nutW, boardBot - boardTop);
    }
    // fret wires
    for (let f = lo + 1; f <= hi; f++) {
      const c = cells[f];
      ctx.fillStyle = '#8b8f99';
      ctx.fillRect(Math.round(c.x + c.w - 1.5 * ui), boardTop, Math.max(1.5, 2.5 * ui), boardBot - boardTop);
    }
    // nut (or a plain edge when the neck starts higher up)
    ctx.fillStyle = lo === 0 ? '#d9d4c7' : '#3a3f4e';
    ctx.fillRect(nutW - 5 * ui, boardTop - 2 * ui, 5 * ui, boardBot - boardTop + 4 * ui);
    // strings, thicker toward the bass
    for (let s = 1; s <= nS; s++) {
      const y = geo.yOfStr(s);
      const th = Math.max(1, (0.9 + (s - 1) * 0.42) * ui);
      ctx.fillStyle = s > nS / 2 ? '#b9b2a4' : '#d8d2c4';
      ctx.fillRect(nutW - 4 * ui, y - th / 2, W - nutW + 4 * ui, th);
      // the open string's name at the nut
      const name = P.Guitar.nice(P.Guitar.pcName(tuning[nS - s], tuning.filter((m) => [1, 3, 6, 8, 10].includes(m % 12)).length >= 3));
      ctx.font = `700 ${Math.min(14 * ui, (boardBot - boardTop) / nS * 0.7)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0d0f14';
      const lx = lo === 0 ? nutW * 0.34 : nutW * 0.42;
      ctx.beginPath(); ctx.arc(lx, y, Math.min(9 * ui, (boardBot - boardTop) / nS * 0.42), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = strColor(s);
      ctx.fillText(lo === 0 ? name : '', lx, y + 0.5 * ui);
    }
    // capo bar
    if (capo > 0 && capo >= lo && capo <= hi) {
      const c = cells[capo];
      ctx.fillStyle = '#3a3f4e';
      roundRect(c.x + c.w * 0.28, boardTop - 6 * ui, c.w * 0.44, boardBot - boardTop + 12 * ui, 5 * ui);
      ctx.fill();
      ctx.fillStyle = '#9aa1b2';
      ctx.font = `600 ${10 * ui}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('CAPO', c.x + c.w / 2, boardTop - 7 * ui);
    }
    // fret numbers under the neck
    ctx.font = `500 ${Math.min(12 * ui * txt, 13 * ui)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let f = Math.max(lo, 1); f <= hi; f++) {
      const c = cells[f];
      if (c.w < 16 * ui && f % 2) continue;
      ctx.fillStyle = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(f) ? '#9aa1b2' : '#5d6475';
      ctx.fillText(String(f), c.x + c.w / 2, geo.top + fbH - geo.numH / 2);
    }
    if (lo > 0) {
      ctx.fillStyle = '#5d6475';
      ctx.fillText('…', nutW / 2, geo.top + fbH - geo.numH / 2);
    }
  }

  // A dot on the neck: filled (play it now), outlined/dashed (coming next) or a flash (what was heard)
  function marker(geo, str, fret, o) {
    const x = xOf(geo, fret), y = geo.yOfStr(str);
    const rad = Math.max(8 * ui, Math.min(17 * ui, (geo.boardBot - geo.boardTop) / geo.nS * 0.5, cellOf(geo, fret).w * 0.4));
    const col = o.color || strColor(str);
    ctx.save();
    if (o.glow) { ctx.shadowColor = col; ctx.shadowBlur = 16 * ui * o.glow; }
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    if (o.fill) { ctx.fillStyle = col; ctx.fill(); }
    else {
      ctx.fillStyle = 'rgba(13,15,20,0.85)';
      ctx.fill();
      ctx.lineWidth = 2 * ui;
      ctx.strokeStyle = col;
      if (o.dash) ctx.setLineDash([4 * ui, 3 * ui]);
      ctx.stroke();
    }
    ctx.restore();
    if (o.label != null) {
      ctx.font = `700 ${Math.max(9, rad * 0.95)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = o.fill ? '#0c0e14' : col;
      ctx.fillText(String(o.label), x, y + 0.5 * ui);
    }
  }

  // Where a note heard (or a key pressed) shows on the neck: the spot the song wants, or the lowest place to play it
  function spotFor(S, geo, midi) {
    const step = S.currentStep;
    const pool = [];
    if (step) pool.push(...step.notes);
    const nxt = S.steps[S.stepIdx - 1];
    if (nxt) pool.push(...nxt.notes);
    const own = pool.find((n) => n.midi === midi && n.str);
    if (own) return { str: own.str, fret: own.fret };
    let best = null;
    geo.tuning.forEach((open, i) => {
      const f = midi - open;
      if (f < geo.capo || f > geo.hi) return;
      if (!best || f < best.fret) best = { str: geo.nS - i, fret: f };
    });
    return best;
  }

  function drawGlows(S, geo, nowMs, lit) {
    if (S.opts.glow === false) return;
    const g = glows[inVideo ? 'video' : 'screen'];
    let dt = (nowMs - g.last) / 1000;
    if (!(dt >= 0 && dt < 0.5)) dt = 0.016;
    g.last = nowMs;
    for (const [k, c] of lit) {
      const cur = g.map.get(k);
      g.map.set(k, { level: Math.min(1, (cur ? cur.level : 0) + dt / 0.05), color: c });
    }
    for (const [k, v] of g.map) {
      if (lit.has(k)) continue;
      v.level *= Math.exp(-dt / 0.16);
      if (v.level < 0.02) g.map.delete(k);
    }
    if (!g.map.size) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [k, v] of g.map) {
      const [str, fret] = k.split(':').map(Number);
      const c = cellOf(geo, fret), cx = c.x + c.w / 2, cy = geo.yOfStr(str), a = v.level;
      const rise = S.gtr.view === 'chords' ? 0 : Math.min(90 * ui, geo.top * 0.25);
      if (rise > 0) {
        const col = ctx.createLinearGradient(0, geo.top, 0, geo.top - rise);
        col.addColorStop(0, rgba(v.color, 0.3 * a));
        col.addColorStop(1, rgba(v.color, 0));
        ctx.fillStyle = col;
        ctx.fillRect(cx - c.w * 0.45, geo.top - rise, c.w * 0.9, rise);
      }
      const r = Math.max(c.w * 0.9, 22 * ui);
      const bloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      bloom.addColorStop(0, rgba(v.color, 0.5 * a));
      bloom.addColorStop(0.45, rgba(v.color, 0.16 * a));
      bloom.addColorStop(1, rgba(v.color, 0));
      ctx.fillStyle = bloom;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- notes view
  // A barre: one finger flat across the strings at the chord's lowest fret. It is one when two or more notes share
  // that fret and every string between them is fretted at or above it (none open or left out).
  function barreOf(geo, notes) {
    const fretted = notes.filter((n) => n.str && n.fret > geo.capo);
    if (fretted.length < 3) return null;
    const fret = Math.min(...fretted.map((n) => n.fret));
    const at = fretted.filter((n) => n.fret === fret).map((n) => n.str);
    if (at.length < 2) return null;
    const a = Math.min(...at), b = Math.max(...at);
    // two ends of 3 strings (an open D shape: 2-3-2) are fingered, not barred; 3+ on the fret, or 4+ strings, are
    if (b - a < 2 || (at.length < 3 && b - a < 3)) return null;
    for (let str = a; str <= b; str++) if (!fretted.some((n) => n.str === str && n.fret >= fret)) return null;
    return { fret, a, b };
  }
  // A note block whose upper half bends over to the right (a bend: the pitch goes up, like moving up the neck)
  function bentPath(x, yb, w, h, dx, r) {
    const top = yb - h, y1 = yb - h * 0.45; // the bend starts a little below the middle
    r = Math.max(0, Math.min(r, w / 2, h / 4));
    ctx.beginPath();
    ctx.moveTo(x + r, yb);
    ctx.lineTo(x + w - r, yb);
    ctx.arcTo(x + w, yb, x + w, yb - r, r);
    ctx.lineTo(x + w, y1);
    ctx.bezierCurveTo(x + w, y1 - (y1 - top) * 0.55, x + w + dx, top + (y1 - top) * 0.35, x + w + dx, top + r);
    ctx.arcTo(x + w + dx, top, x + w + dx - r, top, r);
    ctx.lineTo(x + dx + r, top);
    ctx.arcTo(x + dx, top, x + dx, top + r, r);
    ctx.bezierCurveTo(x + dx, top + (y1 - top) * 0.35, x, y1 - (y1 - top) * 0.55, x, y1);
    ctx.lineTo(x, yb - r);
    ctx.arcTo(x, yb, x + r, yb, r);
    ctx.closePath();
  }
  // "½" -> 1, "full" -> 2, "1½" -> 3 (half steps)
  const bendSemis = (b) => (b === 'full' ? 2 : (parseInt(b, 10) || 0) * 2 + ({ '¼': 0.5, '½': 1, '¾': 1.5 }[b.replace(/^\d+/, '')] || 0));

  // The playing marks of a block of notes: "↗ full" (bend), "╱" "╲" (slide up / down), "h" "p", "~" (vibrato), "harm."
  function techTags(grp) {
    const out = [];
    const add = (s) => { if (!out.includes(s)) out.push(s); };
    for (const n of grp) {
      const t = n.tech;
      if (!t) continue;
      if (t.slideIn) add(t.slideIn === 'up' ? '╱in' : '╲in');
      if (t.hp) add(t.hp);
      if (t.bend) add('↑ ' + t.bend);
      if (t.slide) add(t.slide === 'up' ? 'sl ╱' : 'sl ╲');
      if (t.vib) add('~');
      if (t.harm) add('harm.');
    }
    return out.join('  ');
  }
  function drawBarre(geo, br, dashed) {
    const c = cellOf(geo, br.fret);
    const y1 = geo.yOfStr(br.a), y2 = geo.yOfStr(br.b);
    const bw = Math.min(c.w * 0.5, 22 * ui);
    ctx.save();
    roundRect(c.x + c.w / 2 - bw / 2, y1 - bw / 2, bw, y2 - y1 + bw, bw / 2);
    if (dashed) { ctx.setLineDash([4 * ui, 3 * ui]); ctx.lineWidth = 1.5 * ui; ctx.strokeStyle = 'rgba(232,234,240,0.45)'; ctx.stroke(); }
    else { ctx.fillStyle = 'rgba(232,234,240,0.5)'; ctx.fill(); ctx.lineWidth = 1.5 * ui; ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.stroke(); }
    ctx.restore();
  }

  // An open string played while the hand is up the neck: the frets the hand is on (the notes played with it, else
  // the nearest ones before and after it), so the open note can be shown there, not only far off at the nut.
  // null when the hand is near the nut anyway (less than 4 frets up).
  function openHand(S, geo, n) {
    if (!n.str || n.fret !== geo.capo) return null;
    const key = geo.capo;
    if (n._hand && n._hand.key === key) return n._hand.span;
    const notes = S.song.notes;
    let i = n._idx;
    if (notes[i] !== n) i = n._idx = notes.indexOf(n);
    const fretted = (m) => m.str && m.fret != null && m.fret > geo.capo;
    let set = [];
    for (let j = i - 1; j >= 0 && notes[j].start > n.start - 0.03; j--) if (fretted(notes[j])) set.push(notes[j]);
    for (let j = i + 1; j < notes.length && notes[j].start < n.start + 0.03; j++) if (fretted(notes[j])) set.push(notes[j]);
    if (!set.length) {
      let a = null, b = null;
      for (let j = i - 1; j >= 0 && notes[j].start > n.start - 1; j--) if (fretted(notes[j])) { a = notes[j]; break; }
      for (let j = i + 1; j < notes.length && notes[j].start < n.start + 1; j++) if (fretted(notes[j])) { b = notes[j]; break; }
      set = [a, b].filter(Boolean);
    }
    let span = null;
    if (set.length) {
      const lo = Math.min(...set.map((m) => m.fret)), hi = Math.max(...set.map((m) => m.fret));
      if (lo - geo.capo >= 4) span = { lo, hi };
    }
    n._hand = { key, span };
    return span;
  }

  function drawNotes(S, nowMs) {
    const geo = geometry(S);
    const { top } = geo;
    const t = S.time, tempo = S.tempo;
    const vis = P.Renderer && P.Renderer.visibleFor ? P.Renderer.visibleFor(S) : VISIBLE_SECONDS; // (the "Size" setting)
    const pps = top / (vis * tempo);
    const yOf = (sec) => top - (sec - t) * pps;
    // fret lanes
    for (let f = geo.lo; f <= geo.hi; f++) {
      const c = geo.cells[f];
      if ([3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(f)) { ctx.fillStyle = 'rgba(255,255,255,0.018)'; ctx.fillRect(c.x, 0, c.w, top); }
      ctx.fillStyle = f === geo.capo && f > 0 ? 'rgba(154,161,178,0.25)' : 'rgba(255,255,255,0.045)';
      ctx.fillRect(Math.round(c.x + c.w - ui), 0, Math.max(1, ui), top);
    }
    if (S.song && S.song.bars) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (const b of S.song.bars) { const y = yOf(b); if (y >= -2 && y <= top) ctx.fillRect(0, Math.round(y), W, Math.max(1, Math.round(ui))); }
    }
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 160);
    const step = S.currentStep;
    if (S.song) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, top);
      ctx.clip();
      const notes = S.song.notes;
      const tMax = t + vis * tempo + 0.2, tMin = t - S.song.maxDur - 0.1;
      let lo = 0, hi = notes.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < tMin) lo = mid + 1; else hi = mid; }
      // notes on the same fret at the same moment share one block, striped by string
      const groups = new Map();
      for (let i = lo; i < notes.length && notes[i].start <= tMax; i++) {
        const n = notes[i];
        if (n.fret == null) continue;
        const key = Math.round(n.start * 40) + ':' + n.fret;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(n);
      }
      // The other hand's part (a piano piece on the guitar): faint grey ghosts under the notes, with a dashed edge,
      // where they'd be played. Not yours to play; heard with "Hear both". Grey, not the string's colour, so they
      // stay in the background
      const ghosts = S.song.ghosts;
      if (ghosts && ghosts.length) {
        let g0 = 0, g1 = ghosts.length;
        while (g0 < g1) { const mid = (g0 + g1) >> 1; if (ghosts[mid].start < tMin) g0 = mid + 1; else g1 = mid; }
        ctx.lineWidth = ui;
        ctx.setLineDash([3 * ui, 4 * ui]);
        for (let i = g0; i < ghosts.length && ghosts[i].start <= tMax; i++) {
          const n = ghosts[i];
          if (n.fret == null || !n.str) continue;
          const yb = yOf(n.start), yt = yOf(n.start + n.dur);
          if (yb < 0) continue;
          const c = cellOf(geo, n.fret), w = Math.max(14 * ui, c.w * 0.8), x = c.x + (c.w - w) / 2;
          const h = Math.max(16 * ui, yb - yt - 2 * ui), col = '#aeb4c2';
          roundRect(x, yb - h, w, h, Math.min(7 * ui, w / 3));
          ctx.globalAlpha = 0.045;
          ctx.fillStyle = col;
          ctx.fill();
          ctx.globalAlpha = 0.2;
          ctx.strokeStyle = col;
          ctx.stroke();
          if (h >= 15 * ui) {
            ctx.globalAlpha = 0.32;
            const fs = Math.min(13 * ui * txt, w * 0.5, h * 0.8);
            ctx.font = `600 ${fs}px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillStyle = col;
            const rel = n.fret - geo.capo;
            ctx.fillText(String(geo.capo && rel >= 0 ? rel : n.fret), x + w / 2, yb - 3 * ui);
          }
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      // Muted notes (an "x" in the tab): a short block with an ×, striped in the colours of the strings damped
      // (strings struck together at one fret share a block, as notes do). Not judged (there's no pitch to hear),
      // just shown so the rhythm is there to follow
      const muted = S.song.muted;
      if (muted && muted.length && S.opts.gMuted !== false) {
        let m0 = 0, m1 = muted.length;
        while (m0 < m1) { const mid = (m0 + m1) >> 1; if (muted[mid].start < tMin) m0 = mid + 1; else m1 = mid; }
        const mg = new Map();
        for (let i = m0; i < muted.length && muted[i].start <= tMax; i++) {
          const n = muted[i], key = Math.round(n.start * 40) + ':' + n.fret;
          if (!mg.has(key)) mg.set(key, []);
          mg.get(key).push(n);
        }
        ctx.lineCap = 'round';
        for (const grp of mg.values()) {
          const n = grp[0], yb = yOf(n.start);
          if (yb < 0) continue;
          const c = cellOf(geo, n.fret), w = Math.max(14 * ui, c.w * 0.62), x = c.x + (c.w - w) / 2;
          const h = Math.max(14 * ui, Math.min(22 * ui, yb - yOf(n.start + n.dur) - 2 * ui));
          const past = n.start < t - 0.02;
          ctx.save();
          roundRect(x, yb - h, w, h, Math.min(5 * ui, w / 3));
          ctx.clip();
          grp.forEach((m, k) => {
            ctx.globalAlpha = past ? 0.12 : 0.3;
            ctx.fillStyle = strColor(m.str);
            ctx.fillRect(x + (k * w) / grp.length, yb - h, w / grp.length + 0.5, h);
          });
          ctx.restore();
          roundRect(x, yb - h, w, h, Math.min(5 * ui, w / 3));
          ctx.globalAlpha = past ? 0.3 : 0.8;
          ctx.strokeStyle = grp.length === 1 ? strColor(n.str) : '#aeb4c2';
          ctx.lineWidth = 1.5 * ui;
          ctx.stroke();
          const r = Math.min(w, h) * 0.26, cx = x + w / 2, cy = yb - h / 2;
          ctx.strokeStyle = '#e8eaf0';
          ctx.lineWidth = 2.2 * ui;
          ctx.beginPath();
          ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
          ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      const tagList = []; // playing marks, drawn over all the notes
      // Slides first, under the notes: a band from the sliding note into the note it slides to (or, for a slide
      // in or out of nowhere, a short slanted tail), so the two read as one movement along the string
      const blockW = (f) => { const c = cellOf(geo, f); return Math.max(14 * ui, c.w * 0.8); };
      ctx.lineCap = 'round';
      for (const grp of groups.values()) {
        for (const n of grp) {
          const tk = n.tech;
          if (!tk || !(tk.slide || tk.slideIn) || !n.str) continue;
          const yb = yOf(n.start), top = yOf(n.start + n.dur);
          if (yb < 0) continue;
          const h = Math.max(16 * ui, yb - top - 2 * ui), w = blockW(n.fret), cx = xOf(geo, n.fret);
          const lw = Math.max(6 * ui, w * 0.42);
          ctx.strokeStyle = strColor(n.str);
          ctx.globalAlpha = n.hit && S.mode !== 'listen' ? 0.35 : 0.85;
          ctx.lineWidth = lw;
          if (tk.slide) {
            let to = null;
            if (tk.slideTo) {
              if (n._slideTo === undefined) n._slideTo = notes.find((m) => m.str === n.str && m.start > n.start + 0.01 && m.start < n.start + n.dur + 1.5) || null;
              to = n._slideTo;
            }
            ctx.beginPath();
            ctx.moveTo(cx, yb - h + Math.min(h * 0.3, 14 * ui));
            if (to) {
              const hb = Math.max(16 * ui, yOf(to.start) - yOf(to.start + to.dur) - 2 * ui);
              ctx.lineTo(xOf(geo, to.fret), yOf(to.start) - Math.min(hb * 0.3, 14 * ui));
            } else {
              const d = Math.max(cellOf(geo, n.fret).w * 0.9, 24 * ui) * (tk.slide === 'up' ? 1 : -1);
              ctx.lineTo(cx + d, yb - h - 26 * ui);
            }
            ctx.stroke();
          }
          if (tk.slideIn) {
            const d = Math.max(cellOf(geo, n.fret).w * 0.9, 24 * ui) * (tk.slideIn === 'up' ? -1 : 1);
            ctx.beginPath();
            ctx.moveTo(cx + d, yb + 22 * ui);
            ctx.lineTo(cx, yb - Math.min(h * 0.3, 14 * ui));
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }
      ctx.lineCap = 'butt';
      // An open string while the hand is up the neck is drawn where the hand is: a wide bar across those frets (and a
      // little either side), under the hand's own notes, marked 0 at both ends. Those go first, so they sit underneath.
      const order = [];
      for (const grp of groups.values()) {
        grp.sort((a, b) => a.str - b.str);
        let span = null;
        for (const n of grp) {
          const sp = openHand(S, geo, n);
          if (sp) span = span ? { lo: Math.min(span.lo, sp.lo), hi: Math.max(span.hi, sp.hi) } : { ...sp };
        }
        order.push({ grp, span });
      }
      order.sort((a, b) => (b.span ? 1 : 0) - (a.span ? 1 : 0));
      for (const { grp, span } of order) {
        const n0 = grp[0];
        const yb = yOf(n0.start), yt = yOf(n0.start + Math.max(...grp.map((n) => n.dur)));
        if (yb < 0) continue;
        const c = cellOf(geo, n0.fret);
        let w = Math.max(14 * ui, c.w * 0.8), x = c.x + (c.w - w) / 2;
        let edge = 0;
        if (span) {
          const a = cellOf(geo, span.lo), b = cellOf(geo, span.hi);
          edge = Math.max(24 * ui, a.w * 0.5);
          x = Math.max(cellOf(geo, geo.capo).x + cellOf(geo, geo.capo).w, a.x - edge);
          w = Math.min(W - 2, b.x + b.w + edge) - x;
          edge = Math.min(edge, a.x - x);
        }
        const h = Math.max(16 * ui, yb - yt - 2 * ui);
        const target = step && grp.some((n) => step.notes.includes(n) && !n.hit);
        const hit = grp.every((n) => n.hit), missed = grp.some((n) => n.state === 'missed');
        ctx.globalAlpha = (hit || missed) && S.mode !== 'listen' ? 0.4 : 1;
        // a bent note bends: its upper half curves over toward the higher frets (further for a bigger bend)
        const bent = span ? null : grp.find((n) => n.tech && n.tech.bend);
        const bendDx = bent ? Math.min(c.w * 0.9, 44 * ui) * Math.min(1, Math.max(0.4, bendSemis(bent.tech.bend) / 2)) : 0;
        const shape = () => (bent ? bentPath(x, yb, w, h, bendDx, Math.min(7 * ui, w / 3)) : roundRect(x, yb - h, w, h, Math.min(7 * ui, w / 3)));
        shape();
        ctx.save();
        ctx.clip();
        const sw = w / grp.length;
        if (span) ctx.globalAlpha *= 0.55; // see-through, so the hand's notes on top stand out
        if (bent) { ctx.fillStyle = strColor(bent.str); ctx.fillRect(x, yb - h, w + bendDx + 1, h); }
        else grp.forEach((n, k) => { ctx.fillStyle = strColor(n.str); ctx.fillRect(x + k * sw, yb - h, sw + 0.5, h); });
        ctx.restore();
        shape();
        ctx.lineWidth = (target ? 2 + pulse * 1.5 : span ? 2 : 1) * ui;
        ctx.strokeStyle = target ? '#ffffff' : span ? strColor(n0.str) : 'rgba(0,0,0,0.35)';
        ctx.stroke();
        ctx.globalAlpha = 1;
        P.redOutline(ctx, P.noteRed(grp, nowMs), ui); // a wrong note, or a string of the chord not heard
        // how it's played (from a Guitar Pro file): bends, slides, hammer-ons... in a tag just above the note
        const tags = techTags(grp);
        if (tags && yb - h > 14 * ui) tagList.push({ tags, cx: x + w / 2, top: yb - h, faded: hit && S.mode !== 'listen' });
        // the fret number at the bottom of the block (where it lands), the string names above when there's room
        if (span && h >= 15 * ui) {
          // "0" at both ends, in the bits of the bar the hand's notes don't cover
          const fs = Math.min(17 * ui * txt, Math.max(12 * ui, edge * 0.8), h * 0.8);
          ctx.font = `800 ${fs}px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = '#f4f6fa';
          const ex = Math.max(edge, 14 * ui) / 2;
          ctx.fillText('0', x + ex, yb - 3 * ui);
          ctx.fillText('0', x + w - ex, yb - 3 * ui);
        } else if (h >= 15 * ui) {
          const fs = Math.min(17 * ui * txt, w * 0.62, h * 0.8);
          ctx.font = `800 ${fs}px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = 'rgba(8,10,16,0.9)';
          const rel = n0.fret - geo.capo;
          ctx.fillText(String(geo.capo && rel >= 0 ? rel : n0.fret), x + w / 2, yb - 3 * ui);
          if (S.opts.names && h >= fs + 16 * ui && w >= 22 * ui) {
            ctx.font = `600 ${Math.min(10 * ui * txt, w * 0.3)}px ${FONT}`;
            const label = grp.map((n) => P.Guitar.nice(P.Guitar.pcName(geo.tuning[geo.nS - n.str], false))).join(' ');
            if (ctx.measureText(label).width < w - 4 * ui) ctx.fillText(label, x + w / 2, yb - 5 * ui - fs);
          }
        }
      }
      // how each note is played (from a Guitar Pro file): bends, slides, hammer-ons... in a tag just above it
      ctx.font = `700 ${11 * ui * txt}px ${FONT}`;
      for (const tg of tagList) {
        const tw = ctx.measureText(tg.tags).width, px = 5 * ui, th = 16 * ui * txt;
        const tx = Math.max(2, Math.min(W - tw - px * 2 - 2, tg.cx - tw / 2 - px)), ty = tg.top - th - 3 * ui;
        ctx.globalAlpha = tg.faded ? 0.5 : 1;
        roundRect(tx, ty, tw + px * 2, th, 5 * ui);
        ctx.fillStyle = 'rgba(13,15,20,0.9)';
        ctx.fill();
        ctx.lineWidth = ui;
        ctx.strokeStyle = 'rgba(255,212,138,0.5)';
        ctx.stroke();
        ctx.fillStyle = '#ffd48a';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tg.tags, tx + px, ty + th / 2 + 0.5 * ui);
        ctx.globalAlpha = 1;
      }
      // chord names beside the falling chords
      if (S.opts.chords && S.chords) {
        ctx.font = `600 ${12 * ui * txt}px ${FONT}`;
        for (const ch of S.chords) {
          if (ch.time > tMax || ch.time < t - 0.05 || ch.side === 'right') continue;
          const ns = notes.filter((n) => Math.abs(n.start - ch.time) < 0.03 && n.fret != null);
          if (!ns.length) continue;
          const x0 = Math.min(...ns.map((n) => cellOf(geo, n.fret).x));
          const y = yOf(ch.time);
          // the name, then its number in the key in its own colour and type (as on the piano)
          const num = S.opts.numerals && ch.numeral ? ch.numeral : '';
          const sw = ctx.measureText(ch.chord.symbol).width;
          const numFont = `600 ${10.5 * ui * txt}px Georgia, "Times New Roman", serif`;
          ctx.font = numFont;
          const nw = num ? ctx.measureText(num).width + 6 * ui : 0;
          ctx.font = `600 ${12 * ui * txt}px ${FONT}`;
          const tw = sw + nw;
          const left = x0 - tw - 12 * ui > 2;
          const tx = left ? x0 - tw - 8 * ui : Math.max(...ns.map((n) => { const c = cellOf(geo, n.fret); return c.x + c.w; })) + 8 * ui;
          ctx.fillStyle = 'rgba(18,20,27,0.8)';
          ctx.fillRect(tx - 4 * ui, y - 18 * ui, tw + 8 * ui, 17 * ui);
          ctx.fillStyle = '#e8eaf0';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(ch.chord.symbol, tx, y - 3 * ui);
          if (num) {
            ctx.font = numFont;
            ctx.fillStyle = '#ffc08f';
            ctx.fillText(num, tx + sw + 6 * ui, y - 3.5 * ui);
            ctx.font = `600 ${12 * ui * txt}px ${FONT}`;
          }
        }
      }
      drawFin(S, yOf, top);
      ctx.restore();
    }
    // hit line
    ctx.fillStyle = S.waiting ? `rgba(79,157,255,${0.55 + 0.45 * pulse})` : 'rgba(79,157,255,0.6)';
    ctx.fillRect(0, top - 3 * ui, W, 3 * ui);

    drawBoard(geo);
    const lit = new Map();
    if (S.song) {
      // coming next (dashed), the notes to play now (filled, pulsing), what's sounding
      const near = step && S.mode !== 'listen' && (step.time - t) / tempo < 0.6;
      const after = near ? S.steps[S.stepIdx + 1] : step && S.mode !== 'listen' ? step : null;
      const taken = new Set();
      if (near) for (const n of step.notes) if (!n.hit && n.str) taken.add(n.str + ':' + n.fret);
      // a barre under the dots: for the notes to play now, else for what's sounding; the next one dashed
      const nowSet = near ? step.notes : S.song.notes.filter((n) => n.start <= t && t < n.start + n.dur && (n.hit || S.mode === 'listen'));
      const brNow = barreOf(geo, nowSet), brNext = after ? barreOf(geo, after.notes) : null;
      if (brNext && !(brNow && brNow.fret === brNext.fret && brNow.a === brNext.a && brNow.b === brNext.b)) drawBarre(geo, brNext, true);
      if (brNow) drawBarre(geo, brNow, false);
      // an open string while the hand is up the neck: the string lights up from the nut to where the hand is
      for (const n of near ? step.notes.filter((m) => !m.hit) : nowSet) {
        const sp = openHand(S, geo, n);
        if (!sp) continue;
        const c = cellOf(geo, sp.hi), y = geo.yOfStr(n.str);
        ctx.save();
        ctx.globalAlpha = near ? 0.45 + pulse * 0.35 : 0.55;
        ctx.strokeStyle = strColor(n.str);
        ctx.lineWidth = 4 * ui;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(xOf(geo, n.fret), y);
        ctx.lineTo(c.x + c.w, y);
        ctx.stroke();
        ctx.restore();
      }
      // the other hand's notes sounding now (ghosts): faint dashed rings, under everything that's yours
      if (S.song.ghosts) {
        ctx.save();
        ctx.globalAlpha = 0.3;
        for (const n of S.song.ghosts) {
          if (n.start > t) break;
          if (t < n.start + n.dur && n.str && n.fret != null) marker(geo, n.str, n.fret, { dash: true, color: '#aeb4c2' });
        }
        ctx.restore();
      }
      // muted notes as they're struck: a × on the string, at its fret
      if (S.song.muted && S.opts.gMuted !== false) {
        let m0 = 0, m1 = S.song.muted.length;
        while (m0 < m1) { const mid = (m0 + m1) >> 1; if (S.song.muted[mid].start < t - 0.3) m0 = mid + 1; else m1 = mid; }
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = m0; i < S.song.muted.length && S.song.muted[i].start <= t; i++) {
          const n = S.song.muted[i], age = t - n.start;
          if (age > 0.25) continue;
          const x = xOf(geo, n.fret), y = geo.yOfStr(n.str), r = Math.max(6 * ui, Math.min(11 * ui, (geo.boardBot - geo.boardTop) / geo.nS * 0.32));
          ctx.globalAlpha = 1 - age / 0.25;
          ctx.strokeStyle = strColor(n.str);
          ctx.lineWidth = 3 * ui;
          ctx.beginPath();
          ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r);
          ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (after) for (const n of after.notes) if (n.str && !taken.has(n.str + ':' + n.fret)) marker(geo, n.str, n.fret, { dash: true, label: n.fret - geo.capo >= 0 && geo.capo ? n.fret - geo.capo : n.fret });
      for (const n of S.song.notes) {
        if (n.start > t) break;
        if (t < n.start + n.dur && n.str && (n.hit || S.mode === 'listen')) {
          const k = n.str + ':' + n.fret;
          if (!lit.has(k)) { lit.set(k, strColor(n.str)); marker(geo, n.str, n.fret, { fill: true, label: geo.capo ? n.fret - geo.capo : n.fret }); }
        }
      }
      if (near) for (const n of step.notes) if (!n.hit && n.str) marker(geo, n.str, n.fret, { fill: true, glow: 0.4 + pulse * 0.6, label: geo.capo ? n.fret - geo.capo : n.fret });
      // a red ring where a string of the chord wasn't heard, or where the wanted note was when a wrong one was played
      for (let i = Math.max(0, S.stepIdx - 3); i < Math.min(S.steps.length, S.stepIdx + 1); i++) {
        for (const n of S.steps[i].notes) {
          if (!n.str || !(n.wrongAt || n.missAt)) continue;
          const red = P.noteRed([{ wrongAt: n.wrongAt, missAt: n.missAt }], nowMs);
          if (red <= 0.02) continue;
          const rad = Math.max(8 * ui, Math.min(17 * ui, (geo.boardBot - geo.boardTop) / geo.nS * 0.5, cellOf(geo, n.fret).w * 0.4)) + 3 * ui;
          ctx.beginPath();
          ctx.arc(xOf(geo, n.fret), geo.yOfStr(n.str), rad, 0, Math.PI * 2);
          P.redOutline(ctx, red, ui);
        }
      }
    }
    // what was just heard or pressed
    for (const [midi, fx] of S.keyFx) {
      if (fx.until <= nowMs) continue;
      const sp = spotFor(S, geo, midi);
      if (sp) { marker(geo, sp.str, sp.fret, { fill: true, color: FX[fx.kind] }); lit.set(sp.str + ':' + sp.fret, FX[fx.kind]); }
    }
    for (const [midi, kind] of S.held) {
      const sp = spotFor(S, geo, midi);
      if (sp) { marker(geo, sp.str, sp.fret, { fill: true, color: FX[kind] || FX.heard }); lit.set(sp.str + ':' + sp.fret, FX[kind] || FX.heard); }
    }
    drawGlows(S, geo, nowMs, lit);
  }

  function drawFin(S, yOf, top) {
    const yEnd = Math.min(yOf(S.song.duration + 0.25 * S.tempo), top - 28 * ui); // stops above the fretboard
    if (yEnd < -60) return;
    const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
    grad.addColorStop(0, 'rgba(232,234,240,0)');
    grad.addColorStop(0.5, 'rgba(232,234,240,0.55)');
    grad.addColorStop(1, 'rgba(232,234,240,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(W * 0.2, Math.round(yEnd), W * 0.6, Math.max(1, Math.round(ui)));
    ctx.font = `italic 600 ${Math.max(22, Math.min(40 * ui, W / 30))}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#e8eaf0';
    ctx.fillText('Fin.', W / 2, yEnd - 8 * ui);
  }

  // ---------------------------------------------------------------- chords view
  // The beat grid of the song at time t: { bar, beat (0-based, fractional), beats, barStart, barLen }
  function beatAt(S, t) {
    const song = S.song;
    const beats = song.beats || parseInt((song.info && song.info.time) || '4', 10) || 4;
    const bars = song.bars || [];
    let i = 0;
    while (i + 1 < bars.length && bars[i + 1] <= t) i++;
    const barStart = bars[i] != null ? bars[i] : 0;
    const barLen = bars[i + 1] != null ? bars[i + 1] - barStart : (song.beatSec || 0.6) * beats;
    return { bar: i, beat: ((t - barStart) / barLen) * beats, beats, barStart, barLen };
  }

  // The strums for the bar `beat` is in (from beatAt): the chosen pattern, or "as written": where the tab's own
  // notes start in that bar, down on the beat and up between (down on the 8ths and up between in 16ths)
  function patternAt(S, beat) {
    const fixed = () => P.Guitar.patternsFor(beat.beats).find((p) => p.id === S.gtr.pattern) || P.Guitar.patternsFor(beat.beats)[0];
    const tab = S.song && S.song.tabSong;
    if (S.gtr.pattern !== 'tab' || !tab) return fixed();
    const cache = tab._pats || (tab._pats = new Map());
    if (cache.has(beat.bar)) return cache.get(beat.bar);
    const end = beat.barStart + beat.barLen - 0.01;
    const poss = [];
    for (const n of tab.notes) {
      if (n.start < beat.barStart - 0.01 || n.start >= end) continue;
      const pos = Math.max(0, Math.round(((n.start - beat.barStart) / beat.barLen) * beat.beats * 4) / 4);
      if (!poss.includes(pos)) poss.push(pos);
    }
    poss.sort((a, b) => a - b);
    const sixteenths = poss.some((p) => p % 0.5);
    const pat = { id: 'tab', name: 'As written', hits: poss.map((p) => [p, (sixteenths ? p % 0.5 : p % 1) ? 'U' : 'D']) };
    cache.set(beat.bar, pat);
    return pat;
  }

  function chordBox(S, c, x, y, w, h, big, alpha) {
    const tuning = S.gtr.tuning, nS = tuning.length, capo = S.gtr.capo;
    ctx.globalAlpha = alpha;
    roundRect(x, y, w, h, 12 * ui);
    ctx.fillStyle = '#1b1e27';
    ctx.fill();
    ctx.lineWidth = (big ? 2 : 1) * ui;
    ctx.strokeStyle = big ? '#4f9dff' : '#2f3442';
    ctx.stroke();
    const pad = 12 * ui;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#e8eaf0';
    const nameFs = (big ? 30 : 19) * ui * Math.min(1.2, txt);
    ctx.font = `700 ${nameFs}px ${FONT}`;
    ctx.fillText(P.Guitar.nice(c.name), x + pad, y + pad);
    if (S.opts.numerals && c.numeral) {
      // in the corner if it fits beside the name, else smaller, else left out
      const nameW = ctx.measureText(P.Guitar.nice(c.name)).width;
      const room = w - pad * 2 - nameW - 6 * ui;
      let fs = (big ? 14 : 11) * ui;
      ctx.font = `600 ${fs}px Georgia, serif`;
      const nw = ctx.measureText(c.numeral).width;
      if (nw > room && room > 0) { fs *= Math.max(0.72, room / nw); ctx.font = `600 ${fs}px Georgia, serif`; }
      if (ctx.measureText(c.numeral).width <= room) {
        ctx.fillStyle = '#ffc08f';
        ctx.textAlign = 'right';
        ctx.fillText(c.numeral, x + w - pad, y + pad + 4 * ui);
        ctx.textAlign = 'left';
      }
    }
    if (c.sub) {
      ctx.font = `500 ${11 * ui}px ${FONT}`;
      ctx.fillStyle = '#9aa1b2';
      ctx.fillText(c.sub, x + pad, y + pad + nameFs + 3 * ui);
    }
    const shape = c.shape;
    const dTop = y + pad + nameFs + (c.sub ? 34 : 24) * ui, dBot = y + h - (big ? 24 : 14) * ui;
    const dW = Math.min(w - pad * 2 - 18 * ui, (dBot - dTop) * 0.95);
    if (!shape || dW < 30 * ui || dBot - dTop < 30 * ui) {
      if (!shape) { ctx.fillStyle = '#7d8496'; ctx.font = `500 ${11 * ui}px ${FONT}`; ctx.fillText('no shape found', x + pad, dTop); }
      ctx.globalAlpha = 1;
      return;
    }
    const dx = x + (w - dW) / 2 + 6 * ui, sp = dW / (nS - 1);
    const rows = 4;
    const played = shape.frets.filter((f) => f > capo);
    const first = played.length && Math.max(...played) > capo + rows ? Math.min(...played) : capo + 1; // the fret the box starts at
    const fr = (dBot - dTop) / rows;
    // nut or top line
    ctx.fillStyle = first === capo + 1 ? '#d9d4c7' : '#5a6070';
    ctx.fillRect(dx - ui, dTop - (first === capo + 1 ? 3 * ui : 0), dW + 2 * ui, first === capo + 1 ? 4 * ui : 1.5 * ui);
    ctx.fillStyle = '#5a6070';
    for (let r = 1; r <= rows; r++) ctx.fillRect(dx, dTop + r * fr, dW, Math.max(1, ui));
    for (let i = 0; i < nS; i++) ctx.fillRect(dx + i * sp - 0.5 * ui, dTop, Math.max(1, ui), dBot - dTop);
    if (first > capo + 1) {
      ctx.font = `600 ${(big ? 12 : 10) * ui}px ${FONT}`;
      ctx.fillStyle = '#9aa1b2';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText((first - capo) + 'fr', dx - 6 * ui, dTop + fr / 2);
    }
    // × and ○ above the strings
    ctx.font = `600 ${(big ? 13 : 10) * ui}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    shape.frets.forEach((f, i) => {
      if (f > capo) return;
      ctx.fillStyle = f < 0 ? '#7d8496' : '#c9cdd6';
      ctx.fillText(f < 0 ? '×' : '○', dx + i * sp, dTop - 5 * ui);
    });
    // barre
    const dotR = Math.min(sp * 0.42, fr * 0.36);
    if (shape.barre) {
      const b = shape.barre;
      const idx = shape.frets.map((f, i) => (f === b.fret ? i : -1)).filter((i) => i >= 0);
      if (idx.length >= 2) {
        const yy = dTop + (b.fret - first + 0.5) * fr;
        ctx.fillStyle = '#e8eaf0';
        roundRect(dx + idx[0] * sp - dotR, yy - dotR, (idx[idx.length - 1] - idx[0]) * sp + dotR * 2, dotR * 2, dotR);
        ctx.fill();
      }
    }
    shape.frets.forEach((f, i) => {
      if (f <= capo) return;
      const cx = dx + i * sp, cy = dTop + (f - first + 0.5) * fr;
      ctx.beginPath();
      ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = '#e8eaf0';
      ctx.fill();
      if (big && shape.fingers[i]) {
        ctx.fillStyle = '#12141b';
        ctx.font = `700 ${dotR * 1.15}px ${FONT}`;
        ctx.textBaseline = 'middle';
        ctx.fillText(String(shape.fingers[i]), cx, cy + 0.5 * ui);
      }
    });
    ctx.globalAlpha = 1;
  }

  function drawChords(S, nowMs) {
    const geo = geometry(S);
    const t = S.time;
    const list = (S.song && S.song.chordList) || [];
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 160);
    // below the song title and status in the top-left corner
    const hud = document.querySelector('.hud'), cv = ctx.canvas;
    const hudBot = !inVideo && hud && cv && cv.getBoundingClientRect ? hud.getBoundingClientRect().bottom - cv.getBoundingClientRect().top : 0;
    const areaTop = Math.max(64 * ui, hudBot + 10), areaBot = geo.top - 10 * ui;
    if (!list.length) {
      ctx.fillStyle = '#9aa1b2';
      ctx.font = `500 ${15 * ui}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No chords found in this song: switch to the Notes view to play it note by note.', W / 2, (areaTop + areaBot) / 2);
      drawBoard(geo);
      return;
    }
    let ci = -1;
    for (let i = 0; i < list.length; i++) if (list[i].time <= t + 0.03) ci = i;
    const cur = list[Math.max(0, ci)];
    const started = ci >= 0;
    // cards: the one before (faded), the one now (big), the ones coming
    const avail = areaBot - areaTop;
    const stripH = Math.min(150 * ui, Math.max(96 * ui, avail * 0.34));
    const rowH = Math.max(120 * ui, avail - stripH - 18 * ui);
    const bigW = Math.min(250 * ui, Math.max(170 * ui, W * 0.19)), smallW = Math.min(170 * ui, Math.max(110 * ui, W * 0.12));
    const gap = 14 * ui;
    const bigH = Math.min(rowH, 270 * ui), smallH = bigH * 0.8;
    let x = 18 * ui;
    const by = areaTop + (rowH - bigH);
    const items = [];
    const curIdx = Math.max(0, ci);
    if (curIdx > 0) items.push({ c: list[curIdx - 1], role: 'prev' });
    items.push({ c: cur, role: started ? 'now' : 'next' });
    for (let k = curIdx + 1; k < list.length && items.length < 9; k++) items.push({ c: list[k], role: 'next' });
    const beat = beatAt(S, t);
    for (const it of items) {
      const big = it.role === 'now' || (!started && it.c === cur);
      const w = big ? bigW : smallW, h = big ? bigH : smallH;
      if (x + w > W - 10 * ui) break;
      const c = it.c;
      let sub = '';
      if (big && started) {
        const left = (c.time + c.dur - t) / (beat.barLen / beat.beats);
        sub = 'now' + (left > 0.2 ? ' · ' + Math.ceil(left - 0.05) + ' beat' + (Math.ceil(left - 0.05) === 1 ? '' : 's') + ' left' : '');
      } else if (it.role === 'next') {
        const inS = (c.time - t) / S.tempo;
        sub = c.section ? c.section : inS < 0.05 ? 'now' : 'in ' + (inS < 10 ? inS.toFixed(1) : Math.round(inS)) + ' s';
      } else sub = 'done';
      chordBox(S, { ...c, sub }, x, by + (bigH - h), w, h, big, it.role === 'prev' ? 0.45 : 1);
      if (big && started) {
        const p = Math.max(0, Math.min(1, (t - c.time) / c.dur));
        ctx.fillStyle = '#2a2f3d';
        roundRect(x + 12 * ui, by + h - 12 * ui, w - 24 * ui, 4 * ui, 2 * ui); ctx.fill();
        ctx.fillStyle = '#4f9dff';
        roundRect(x + 12 * ui, by + h - 12 * ui, (w - 24 * ui) * p, 4 * ui, 2 * ui); ctx.fill();
      }
      x += w + gap;
    }

    // strum pattern for this bar
    const sy = areaBot - stripH;
    const pat = patternAt(S, beat);
    const pw = Math.min(W * 0.55, 640 * ui);
    roundRect(18 * ui, sy, pw, stripH, 12 * ui);
    ctx.fillStyle = '#1b1e27';
    ctx.fill();
    ctx.fillStyle = '#9aa1b2';
    ctx.font = `500 ${12 * ui}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Strum: ' + pat.name.toLowerCase(), 32 * ui, sy + 10 * ui);
    const cells = pat.hits;
    const cw = Math.min(86 * ui, (pw - 28 * ui) / Math.max(4, cells.length) - 6 * ui);
    const ch = stripH - 40 * ui;
    const beatLen = beat.barLen / beat.beats;
    let curHit = -1;
    if (started) cells.forEach((hh, k) => { if (hh[0] <= beat.beat + 0.06) curHit = k; });
    cells.forEach(([pos, dir], k) => {
      const cx = 32 * ui + k * (cw + 6 * ui), cy = sy + 30 * ui;
      const isNow = k === curHit && beat.beat - pos < 0.5;
      const hitT = beat.barStart + pos * beatLen;
      const past = started && (k < curHit || (k === curHit && !isNow));
      let mark = '';
      if (past || isNow) {
        const st = S.strumTimes || [];
        const got = st.some((x2) => Math.abs(x2 - hitT) < 0.14 * S.tempo + 0.04);
        if (S.mode !== 'listen') mark = got ? '✓' : past ? '·' : '';
      }
      roundRect(cx, cy, cw, ch, 9 * ui);
      ctx.fillStyle = isNow ? '#1d2c45' : '#12141b';
      ctx.fill();
      ctx.lineWidth = (isNow ? 2 : 1) * ui;
      ctx.strokeStyle = isNow ? `rgba(79,157,255,${0.7 + 0.3 * pulse})` : '#2f3442';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = past ? '#6b7282' : '#e8eaf0';
      ctx.font = `700 ${Math.min(30 * ui, ch * 0.42)}px ${FONT}`;
      ctx.fillText(dir === 'D' ? '↓' : '↑', cx + cw / 2, cy + ch * 0.36);
      ctx.font = `500 ${Math.min(13 * ui, ch * 0.2)}px ${FONT}`;
      ctx.fillStyle = '#9aa1b2';
      const count = Number.isInteger(pos) ? String(Math.floor(pos) + 1) : { 0.25: 'e', 0.5: '&', 0.75: 'a' }[Math.round((pos % 1) * 4) / 4] || '·';
      ctx.fillText(count, cx + cw / 2, cy + ch * 0.68);
      if (mark) {
        ctx.font = `700 ${Math.min(12 * ui, ch * 0.18)}px ${FONT}`;
        ctx.fillStyle = mark === '✓' ? '#3ddc84' : '#6b7282';
        ctx.fillText(mark, cx + cw / 2, cy + ch * 0.88);
      }
    });

    // what the strings did on this chord
    const hx = 18 * ui + pw + 16 * ui, hw = W - hx - 18 * ui;
    if (hw > 220 * ui) {
      roundRect(hx, sy, hw, stripH, 12 * ui);
      ctx.fillStyle = '#1b1e27';
      ctx.fill();
      const step = S.currentStep;
      const ns = started ? S.song.notes.filter((n) => n.chordRef === cur) : [];
      const hits = ns.filter((n) => n.heard).length, passed = ns.length && ns.every((n) => n.hit);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `500 ${12 * ui}px ${FONT}`;
      ctx.fillStyle = '#9aa1b2';
      ctx.fillText(S.mode === 'listen' ? 'Listening' : started ? 'This chord' : 'Get ready', hx + 14 * ui, sy + 10 * ui);
      ctx.font = `700 ${Math.min(20 * ui, stripH * 0.16)}px ${FONT}`;
      const need = ns.length ? P.app.chordNeed(ns.length) : 0;
      const done = ns.length && hits >= need;
      ctx.fillStyle = done ? '#3ddc84' : '#e8eaf0';
      const msg = !started ? 'Play ' + P.Guitar.nice(cur.name) + ' to start' : S.mode === 'listen' || (passed && !hits) ? P.Guitar.nice(cur.name) : done ? P.Guitar.nice(cur.name) + ' · ' + hits + ' of ' + ns.length + ' strings heard' : 'Strum ' + P.Guitar.nice(cur.name);
      ctx.fillText(msg, hx + 14 * ui, sy + 28 * ui);
      const chips = (cur.shape ? cur.shape.frets : []).map((f, i) => ({ f, str: geo.nS - i }));
      const cwd = Math.min(64 * ui, (hw - 28 * ui) / Math.max(1, chips.length) - 6 * ui), chh = Math.min(40 * ui, stripH - 70 * ui);
      chips.slice().reverse().forEach((c, k) => {
        const n = ns.find((q) => q.str === c.str);
        const cx = hx + 14 * ui + k * (cwd + 6 * ui), cy = sy + stripH - chh - 12 * ui;
        roundRect(cx, cy, cwd, chh, 8 * ui);
        ctx.fillStyle = '#12141b';
        ctx.fill();
        ctx.lineWidth = ui;
        ctx.strokeStyle = n && n.heard ? '#3ddc84' : c.f < 0 ? '#2f3442' : rgba(strColor(c.str), 0.6);
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${Math.min(13 * ui, chh * 0.34)}px ${FONT}`;
        ctx.fillStyle = c.f < 0 ? '#5d6475' : strColor(c.str);
        const open = geo.tuning[geo.nS - c.str];
        ctx.fillText(P.Guitar.nice(P.Guitar.pcName(open, false)), cx + cwd / 2, cy + chh * 0.32);
        ctx.font = `500 ${Math.min(11 * ui, chh * 0.28)}px ${FONT}`;
        ctx.fillStyle = n && n.heard ? '#3ddc84' : '#7d8496';
        ctx.fillText(c.f < 0 ? 'muted' : n && n.heard ? '✓' : P.Guitar.nice(P.Guitar.pcName(open + c.f, false)), cx + cwd / 2, cy + chh * 0.72);
      });
    }

    // the neck: the chord to hold now, the next one dashed
    drawBoard(geo);
    const lit = new Map();
    const next = list[curIdx + (started ? 1 : 0)] && started ? list[curIdx + 1] : null;
    const show = started ? cur : list[0];
    if (next && next.shape) next.shape.frets.forEach((f, i) => { if (f > geo.capo) marker(geo, geo.nS - i, f, { dash: true, color: '#9aa1b2', label: next.shape.fingers[i] || '' }); });
    if (show && show.shape) {
      const sh = show.shape;
      if (sh.barre) {
        const idx = sh.frets.map((f, i) => (f === sh.barre.fret ? i : -1)).filter((i) => i >= 0);
        if (idx.length >= 2) {
          const c = cellOf(geo, sh.barre.fret);
          const y1 = geo.yOfStr(geo.nS - idx[idx.length - 1]), y2 = geo.yOfStr(geo.nS - idx[0]);
          const bw = Math.min(c.w * 0.5, 22 * ui);
          ctx.fillStyle = 'rgba(232,234,240,0.35)';
          roundRect(c.x + c.w / 2 - bw / 2, y1 - bw / 2, bw, y2 - y1 + bw, bw / 2);
          ctx.fill();
        }
      }
      sh.frets.forEach((f, i) => {
        const str = geo.nS - i;
        if (f < 0) {
          ctx.font = `700 ${12 * ui}px ${FONT}`;
          ctx.fillStyle = '#ff8080';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('×', geo.nutW * 0.78, geo.yOfStr(str));
          return;
        }
        const n = S.song.notes.find((q) => q.chordRef === show && q.str === str);
        const sounding = S.mode === 'listen' ? started : n && n.hit;
        if (f <= geo.capo) {
          // open string: ring it at the nut (or the capo)
          if (sounding) lit.set(str + ':' + f, strColor(str));
          marker(geo, str, f, { fill: !!sounding, label: '○', glow: sounding ? 0.6 : 0 });
          return;
        }
        if (sounding) lit.set(str + ':' + f, strColor(str));
        marker(geo, str, f, { fill: true, glow: started && !sounding ? 0.3 + 0.5 * pulse : sounding ? 0.8 : 0, label: sh.fingers[i] || '' });
      });
    }
    for (const [midi, fx] of S.keyFx) {
      if (fx.until <= nowMs || fx.kind !== 'bad') continue;
      const sp = spotFor(S, geo, midi);
      if (sp) marker(geo, sp.str, sp.fret, { fill: true, color: FX.bad });
    }
    drawGlows(S, geo, nowMs, lit);
  }

  P.GuitarView = {
    draw(c2d, S, nowMs, env) {
      ctx = c2d; W = env.W; H = env.H; ui = env.ui; txt = env.txt; barH = env.barH; inVideo = env.inVideo;
      if (S.song && S.song.chordList && S.gtr.view === 'chords') drawChords(S, nowMs);
      else drawNotes(S, nowMs);
    },
    beatAt,
    patternAt,
    colors: SC,
  };

  // ---------------------------------------------------------------- tab strip (top of the screen)
  // Tab lines with fret numbers scrolling past a playhead; for chord sheets, the chord names in time.
  let tcv = null, tctx = null, tW = 0, tH = 0, tdpr = 1;
  // The chord names in a row (top y, height h) under the tab: each at the x where its chord starts
  function laneNames(c, list, t, X, y, h, s, w) {
    c.fillStyle = '#ece6d8';
    c.fillRect(0, y, w, h);
    c.fillStyle = '#d6cfbf';
    c.fillRect(0, y, w, Math.max(1, s));
    c.font = `700 ${15 * s}px ${FONT}`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    for (const ch of list) {
      const x = X(ch.time);
      if (x == null || x > w + 10 || x < -200) continue;
      c.fillStyle = ch.time + ch.dur < t ? '#a8a398' : '#b5541b';
      c.fillText(P.Guitar.nice(ch.name), x + 2 * s, y + h / 2 + 1 * s);
    }
  }
  P.TabStrip = {
    attach(canvas) {
      tcv = canvas;
      tctx = canvas.getContext('2d');
    },
    naturalHeight(S) {
      if (!S.song) return 0;
      if (S.song.chordList && (S.song.chordOnly || S.gtr.view === 'chords') && !S.song.tabSong) return 74;
      return 34 + S.gtr.tuning.length * 17 + 16 + (S.song.tabSong ? 30 : 0);
    },
    draw(S, playX, scale) {
      if (!tcv || !S.song) return;
      const r = tcv.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (r.width !== tW || r.height !== tH || dpr !== tdpr) {
        tW = r.width; tH = r.height; tdpr = dpr;
        tcv.width = Math.round(tW * dpr); tcv.height = Math.round(tH * dpr);
      }
      tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const k = tcv.offsetWidth ? r.width / tcv.offsetWidth : 1; // (a zoomed page: screen pixels per page pixel)
      this.drawInto(tctx, S, playX * k, (scale || 1) * k, tW, tH);
    },
    // The strip drawn into any 2D context of width tW and height tH (the app's own strip, or a video frame)
    drawInto(c, S, playX, scale, tW, tH) {
      const s = scale || 1, t = S.time;
      c.fillStyle = '#fbfaf7';
      c.fillRect(0, 0, tW, tH);
      const pps = 150 * s;
      const X = (sec) => playX + (sec - t) * pps;
      const t0 = t - playX / pps - 1, t1 = t + (tW - playX) / pps + 1;
      const song = S.song;
      const chordMode = song.chordList && (song.chordOnly || S.gtr.view === 'chords');
      const nS = S.gtr.tuning.length;
      const lineTop = 30 * s, gapY = 17 * s;
      const lineY = (str) => lineTop + (str - 1) * gapY;
      const bottom = chordMode ? tH - 8 * s : lineY(nS);
      // bar lines
      c.fillStyle = '#9b978d';
      for (const b of song.bars || []) {
        if (b < t0 || b > t1) continue;
        c.fillRect(Math.round(X(b)), chordMode ? 26 * s : lineTop, Math.max(1, s), bottom - (chordMode ? 26 * s : lineTop));
      }
      if (chordMode && !song.tabSong) {
        c.textAlign = 'left';
        c.textBaseline = 'alphabetic';
        for (const ch of song.chordList) {
          if (ch.time + ch.dur < t0 || ch.time > t1) continue;
          const x = X(ch.time) + 6 * s;
          if (ch.section) { c.font = `600 ${11 * s}px ${FONT}`; c.fillStyle = '#8a857a'; c.fillText(ch.section.toUpperCase(), x, 18 * s); }
          c.font = `700 ${22 * s}px ${FONT}`;
          c.fillStyle = ch.time + ch.dur < t ? '#a8a398' : '#b5541b';
          c.fillText(P.Guitar.nice(ch.name), x, 52 * s);
        }
        return;
      }
      for (let k = 1; k <= nS; k++) { c.fillStyle = '#8d8a82'; c.fillRect(0, Math.round(lineY(k)), tW, Math.max(1, s)); }
      // chord names above (in the chords view they go in their own row under the tab)
      if (!chordMode && S.opts.chords && S.chords) {
        c.font = `600 ${12 * s}px ${FONT}`;
        c.fillStyle = '#b5541b';
        c.textAlign = 'left';
        c.textBaseline = 'alphabetic';
        for (const ch of S.chords) if (ch.side !== 'right' && ch.time >= t0 && ch.time <= t1) c.fillText(ch.chord.symbol, X(ch.time) - 4 * s, 18 * s);
      }
      c.font = `600 ${13 * s}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const notes = chordMode ? song.tabSong.notes : song.notes;
      let lo = 0, hi = notes.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < t0) lo = mid + 1; else hi = mid; }
      for (let i = lo; i < notes.length && notes[i].start <= t1; i++) {
        const n = notes[i];
        if (n.str == null) continue;
        const label = String(S.gtr.capo ? n.fret - S.gtr.capo : n.fret);
        const x = X(n.start), y = lineY(n.str);
        const w = c.measureText(label).width + 4 * s;
        c.fillStyle = '#fbfaf7';
        c.fillRect(x - w / 2, y - 7 * s, w, 14 * s);
        c.fillStyle = n.start + n.dur < t ? '#a8a398' : '#1b1e27';
        c.fillText(label, x, y + 0.5 * s);
      }
      // "TAB" at the left edge
      c.fillStyle = 'rgba(251,250,247,0.92)';
      c.fillRect(0, lineTop - 4 * s, 26 * s, bottom - lineTop + 8 * s);
      c.fillStyle = '#1b1e27';
      c.font = `700 ${Math.min(12 * s, (bottom - lineTop) / 3.6)}px Georgia, serif`;
      const ys = [0.22, 0.5, 0.78].map((f) => lineTop + (bottom - lineTop) * f);
      ['T', 'A', 'B'].forEach((ch, k) => c.fillText(ch, 13 * s, ys[k]));
      if (chordMode) laneNames(c, song.chordList, t, X, lineY(nS) + 16 * s, 30 * s, s, tW);
    },
    // The row of chord names under the file's own tab (drawn by alphaTab above it), lined up with its notes
    drawLane(S, playX, scale, atH, laneH) {
      if (!tcv || !S.song || !S.song.chordList) return;
      const r = tcv.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (r.width !== tW || r.height !== tH || dpr !== tdpr) {
        tW = r.width; tH = r.height; tdpr = dpr;
        tcv.width = Math.round(tW * dpr); tcv.height = Math.round(tH * dpr);
      }
      const c = tctx, t = S.time;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, tW, tH);
      const sx = P.AtStrip.scrollAt(S, t);
      if (sx == null) return;
      // (the canvas is sized in screen pixels, the alphaTab drawing in the page's own: they differ when the page is zoomed)
      const k = tcv.offsetWidth ? r.width / tcv.offsetWidth : 1;
      const X = (sec) => { const x = P.AtStrip.xAt(S, sec); return x == null ? null : k * (playX + (x - sx) * scale); };
      laneNames(c, S.song.chordList.filter((ch) => Math.abs(ch.time - t) < 40), t, X, k * atH * scale, k * laneH * scale, k * scale, tW);
    },
  };
})();
