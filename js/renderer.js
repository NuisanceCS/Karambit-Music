// Draws the falling notes, the keyboard and the chord-name bar on one canvas.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const COLORS = {
    R: '#4f9dff', Rlight: '#a9cdff', Rdark: '#1d4f91',
    L: '#ff9a4d', Llight: '#ffd0a8', Ldark: '#8f4612',
    other: 'rgba(150,155,175,0.28)',
    good: '#3ddc84', bad: '#ff5c5c', heard: '#b48cff',
    middleC: '#a4161a',
  };
  const VISIBLE_SECONDS = 3; // real seconds of music shown above the keyboard (at the normal note size)
  // "Size" stretches the falling notes: bigger means taller notes, further apart, falling faster (fewer seconds shown)
  const visibleFor = (S) => VISIBLE_SECONDS / Math.max(0.5, Math.min(3, ((S && S.opts && S.opts.noteSize) || 100) / 100));
  const LYR_H = 44;          // lyrics bar under the keys (only when the song has lyrics)
  const FONT = '-apple-system, "Segoe UI", sans-serif';

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  let geo = null;
  let barH = 0;     // height of the lyrics bar this frame (0 = no bar)
  let inVideo = false; // drawing a video frame (drawTo), not the app's own canvas
  let lyricsOk = true; // video frames can turn the lyrics bar off
  let ui = 1;       // size of lines and text: 1 on screen, bigger for video frames
  let txt = 1;      // extra boost for note names, so they read well in a video
  // Glow on keys being played: each key's glow fades in and out smoothly. { level 0-1, color } by midi number
  // (the app's own screen and video frames keep separate ones)
  const glows = { screen: { map: new Map(), last: 0 }, video: { map: new Map(), last: 0 } };
  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  function resize() {
    dpr = window.devicePixelRatio || 1;
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    geo = null;
  }

  function layout(lo, hi) {
    const kbH = Math.max(80 * ui, Math.min(170 * ui, H * 0.26));
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!P.isBlack(m)) whites.push(m);
    const ww = W / whites.length;
    const keys = {};
    whites.forEach((m, i) => (keys[m] = { x: i * ww, w: ww, black: false }));
    const bw = ww * 0.62;
    for (let m = lo; m <= hi; m++) {
      if (P.isBlack(m) && keys[m - 1]) keys[m] = { x: keys[m - 1].x + ww - bw / 2, w: bw, black: true };
    }
    const barTop = H - barH;
    return { lo, hi, keys, kbTop: barTop - kbH, kbH, barTop, ww, W, H };
  }

  // How red a falling note's outline glows (0-1): a wrong note played while it was wanted (holds, then fades),
  // a string of a chord that counted without it (flashes, then fades), a note let go by in play-along (stays)
  P.noteRed = (grp, nowMs) => {
    let red = 0;
    for (const n of grp) {
      if (n.state === 'missed') red = Math.max(red, 0.75);
      const w = nowMs - (n.wrongAt || -1e9), m = nowMs - (n.missAt || -1e9);
      if (w >= 0 && w < 900) red = Math.max(red, w < 250 ? 1 : 1 - (w - 250) / 650);
      if (m >= 0 && m < 1000) red = Math.max(red, (1 - m / 1000) * (0.55 + 0.45 * Math.cos(m / 55)));
    }
    return red;
  };
  // The red outline and glow, around the shape just drawn (its path is still current)
  P.redOutline = (c, red, ui) => {
    if (!(red > 0.02)) return;
    c.save();
    c.shadowColor = `rgba(255,50,50,${red})`;
    c.shadowBlur = 20 * ui;
    c.lineWidth = 3.5 * ui;
    c.strokeStyle = `rgba(255,86,86,${red})`;
    c.stroke();
    c.stroke(); // twice: a stronger glow
    c.restore();
  };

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

  const shortName = (n) => (n.name || P.noteName(n.midi)).replace(/-?\d+$/, '');

  // x-span of a chord's keys
  function spanOf(midis, keys) {
    let x0 = Infinity, x1 = -Infinity;
    for (const m of midis) { const k = keys[m]; if (k) { x0 = Math.min(x0, k.x); x1 = Math.max(x1, k.x + k.w); } }
    return x0 < x1 ? [x0, x1] : null;
  }

  // Lyrics bar, karaoke style: the current line, sung syllables white, the one being sung blue, the rest dim.
  function drawLyrics(S, top, big) {
    const L = S.song.lyrics || [], lines = S.song.lyricLines || [], t = S.time;
    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, top, W, barH);
    ctx.fillStyle = '#2f3442';
    ctx.fillRect(0, top, W, Math.max(1, Math.round(ui)));
    if (!L.length || !lines.length) {
      ctx.font = `400 ${14 * ui}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = S.lyricEditing ? '#6b7282' : '#3d4352';
      ctx.fillText(S.lyricEditing ? 'No words yet: click a note (or a rest) in the sheet music to add one' : 'No lyrics', W / 2, top + barH / 2 + ui);
      return;
    }
    // the last syllable that has started
    let lo = 0, hi = L.length - 1, cur = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (L[mid].t <= t + 0.02) { cur = mid; lo = mid + 1; } else hi = mid - 1; }
    let li = cur >= 0 ? L[cur].line : 0;
    const nx = L[cur + 1];
    // Keep a sung line up until the next one is nearly due, so its last word doesn't vanish the
    // moment it's sung. The shorter the pause between lines, the later the switch. In a long
    // break (an instrumental), the next line appears 2.5 s after this one ends, to read ahead.
    if (cur >= 0 && nx && nx.line !== li) {
      const rest = nx.t - L[cur].end;
      // ...and the line's last word always gets at least 80% of its time on screen
      const lead = Math.min(0.9 * S.tempo, Math.max(0.25 * S.tempo, 0.4 * rest), 0.2 * (nx.t - L[cur].t));
      if (nx.t - t < lead || (rest > 4 && t > L[cur].end + 2.5)) li = nx.line;
    }
    const ln = lines[li];
    const pieces = [];
    for (let i = ln.from; i <= ln.to; i++) pieces.push({ i, text: L[i].text + (i < ln.to && !L[i].joinNext ? ' ' : '') });
    let fs = 19 * ui * (big ? 1.25 : 1);
    const pad = (big ? 16 : 122) * ui; // on screen, keep clear of the Edit lyrics button on the left
    ctx.font = `600 ${fs}px ${FONT}`;
    let total = pieces.reduce((w, p) => w + ctx.measureText(p.text).width, 0);
    if (total > W - pad * 2) { fs *= (W - pad * 2) / total; ctx.font = `600 ${fs}px ${FONT}`; total = pieces.reduce((w, p) => w + ctx.measureText(p.text).width, 0); }
    const y = top + barH / 2 + ui;
    let x = (W - total) / 2;
    const left = x, right = x + total;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const p of pieces) {
      const now = p.i === cur;
      const own = L[p.i].color; // a colour picked in the lyrics editor
      if (own) {
        ctx.fillStyle = own;
        ctx.globalAlpha = p.i <= cur ? 1 : 0.55;
        if (now) { ctx.shadowColor = own; ctx.shadowBlur = 16 * ui; }
      } else {
        ctx.fillStyle = p.i < cur ? '#e8eaf0' : now ? '#4f9dff' : '#6b7282';
        if (now) { ctx.shadowColor = 'rgba(79,157,255,0.5)'; ctx.shadowBlur = 12 * ui; }
      }
      ctx.fillText(p.text, x, y);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      x += ctx.measureText(p.text).width;
    }
    // a small label on the left, and the next line faintly on the right, when there's room
    ctx.font = `600 ${12 * ui * (big ? 1.2 : 1)}px ${FONT}`;
    const tag = '♪ LYRICS';
    const tagW = ctx.measureText(tag).width;
    if (big && left > tagW + 28 * ui) { ctx.fillStyle = '#6b7282'; ctx.fillText(tag, 14 * ui, y); } // on screen the Edit lyrics button sits here
    const next = lines[li + 1];
    if (next) {
      ctx.font = `400 ${13 * ui * (big ? 1.2 : 1)}px ${FONT}`;
      const gap = 36 * ui;
      const room = W - pad - (right + gap);
      if (room >= 90 * ui) {
        let s = '';
        for (let i = next.from; i <= next.to; i++) s += L[i].text + (i < next.to && !L[i].joinNext ? ' ' : '');
        if (ctx.measureText(s).width > room) {
          s += '…';
          while (s.length > 2 && ctx.measureText(s).width > room) s = s.replace(/\s*\S*…$/, '…');
        }
        if (ctx.measureText(s).width <= room && s !== '…') {
          ctx.textAlign = 'left';
          ctx.fillStyle = '#525a6a';
          ctx.fillText(s, right + gap, y);
        }
      }
    }
  }

  P.Renderer = {
    init(c) {
      canvas = c;
      ctx = c.getContext('2d');
      resize();
      new ResizeObserver(resize).observe(c);
    },
    get geometry() { return geo; },
    get visibleSeconds() { return visibleFor(P.state); },
    visibleFor,
    // Draw one frame into another 2D context (used for video export). o: { width, height, scale, textScale, lyrics }
    drawTo(c2d, S, nowMs, o) {
      const saved = [ctx, W, H, dpr, geo, barH, ui, txt, lyricsOk];
      ctx = c2d; W = o.width; H = o.height; dpr = 1; geo = null;
      lyricsOk = !!o.lyrics; ui = o.scale || 1; txt = o.textScale || 1; inVideo = true;
      try { this.draw(S, nowMs); } finally { [ctx, W, H, dpr, geo, barH, ui, txt, lyricsOk] = saved; inVideo = false; }
    },

    draw(S, nowMs) {
      if (!W || !H) return;
      const big = txt > 1; // video frames: a slightly bigger lyrics bar
      // (while the lyrics editor is open the bar always shows, even for a song with no words yet; and in the app
      // it stays for any song whose words can be edited, so the Edit lyrics button keeps its place)
      const editable = !inVideo && S.instrument !== 'guitar' && S.song && S.song.applyLyrics && /^lib:/.test(S.songKey || '') && P.Sheet && P.Sheet.ready;
      const hasLyrics = lyricsOk && S.song && (S.lyricEditing || (S.opts.lyrics !== false && (editable || (S.song.lyrics && S.song.lyrics.length))));
      barH = hasLyrics ? Math.round(LYR_H * ui * (big ? 1.2 : 1)) : 0;
      if (S.instrument === 'guitar' && S.gtr && P.GuitarView) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#12141b';
        ctx.fillRect(0, 0, W, H);
        P.GuitarView.draw(ctx, S, nowMs, { W, H, ui, txt, barH, inVideo });
        if (barH) drawLyrics(S, H - barH, big);
        return;
      }
      if (!geo || geo.lo !== S.range.lo || geo.hi !== S.range.hi || geo.W !== W || geo.H !== H || geo.barTop !== H - barH) geo = layout(S.range.lo, S.range.hi);
      const { keys, kbTop, kbH, barTop } = geo;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#12141b';
      ctx.fillRect(0, 0, W, H);

      // Lane guides: a line at every C, a faint band on black-key lanes, middle C lane tinted
      for (let m = geo.lo; m <= geo.hi; m++) {
        const k = keys[m];
        if (!k) continue;
        if (k.black) { ctx.fillStyle = 'rgba(255,255,255,0.018)'; ctx.fillRect(k.x, 0, k.w, kbTop); }
        else if (m % 12 === 0) {
          ctx.fillStyle = m === 60 ? 'rgba(164,22,26,0.4)' : 'rgba(255,255,255,0.07)';
          ctx.fillRect(Math.round(k.x), 0, Math.max(1, Math.round(ui)), kbTop);
        }
      }

      const tempo = S.tempo;
      const pps = kbTop / (visibleFor(S) * tempo); // pixels per song-second
      const t = S.time;
      const yOf = (sec) => kbTop - (sec - t) * pps;

      if (S.song && S.song.bars) {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        for (const b of S.song.bars) {
          const y = yOf(b);
          if (y < -2 || y > kbTop) continue;
          ctx.fillRect(0, Math.round(y), W, Math.max(1, Math.round(ui)));
        }
      }

      const pulse = 0.5 + 0.5 * Math.sin(nowMs / 160);
      const step = S.currentStep;

      // Falling notes
      if (S.song) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, kbTop);
        ctx.clip();
        const notes = S.song.notes;
        const tMax = t + visibleFor(S) * tempo + 0.2;
        let lo = 0, hi = notes.length;
        const tMin = t - S.song.maxDur - 0.1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < tMin) lo = mid + 1; else hi = mid; }
        for (const pass of [false, true]) {
          for (let i = lo; i < notes.length && notes[i].start <= tMax; i++) {
            const n = notes[i];
            const k = keys[n.midi];
            if (!k || k.black !== pass) continue;
            const yb = yOf(n.start), yt = yOf(n.start + n.dur);
            if (yb < 0) continue;
            const h = Math.max(6 * ui, yb - yt - 2 * ui);
            const inset = Math.min(2 * ui, k.w * 0.1);
            const x = k.x + inset, w = k.w - inset * 2;
            const active = S.isActive(n);
            const isTarget = step && step.notes.includes(n) && !n.hit;
            let fill;
            if (!active) fill = COLORS.other;
            else fill = COLORS[n.hand];
            ctx.globalAlpha = active && (n.hit || n.state === 'missed') ? 0.45 : 1;
            roundRect(x, yb - h, w, h, Math.min(5 * ui, w / 3));
            ctx.fillStyle = fill;
            ctx.fill();
            if (active) {
              ctx.lineWidth = (isTarget ? 2 + pulse * 1.5 : 1) * ui;
              ctx.strokeStyle = isTarget ? '#ffffff' : COLORS[n.hand + 'dark'];
              ctx.stroke();
              ctx.globalAlpha = 1;
              P.redOutline(ctx, P.noteRed([n], nowMs), ui);
            }
            ctx.globalAlpha = 1;
            if (S.opts.names && active && w >= 12 && h >= 15 * ui) {
              ctx.fillStyle = 'rgba(8,12,24,0.85)';
              ctx.font = `600 ${Math.min(13 * ui * txt, w * 0.6)}px ${FONT}`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(shortName(n), x + w / 2, yb - 3 * ui);
            }
          }
        }
        // Chord names next to the falling chords, so you see them coming
        if (S.opts.chords && S.chords) {
          ctx.font = `600 ${12 * ui * txt}px ${FONT}`;
          ctx.textBaseline = 'bottom';
          const cs = ui * txt;
          for (const c of S.chords) {
            if (c.time > tMax || c.time < t - 0.05) continue;
            const span = spanOf(c.midis, keys);
            if (!span) continue;
            const y = yOf(c.time);
            const num = S.opts.numerals && c.numeral ? c.numeral : '';
            const sw = ctx.measureText(c.chord.symbol).width;
            ctx.font = `600 ${10.5 * ui * txt}px Georgia, "Times New Roman", serif`;
            const nw = num ? ctx.measureText(num).width + 6 * cs : 0;
            ctx.font = `600 ${12 * ui * txt}px ${FONT}`;
            const tw = sw + nw;
            const roomLeft = span[0] - tw - 10 * cs > 4, roomRight = span[1] + tw + 10 * cs < W - 4;
            const left = c.side === 'right' ? !roomRight : roomLeft;
            const tx = left ? span[0] - 6 * cs : span[1] + 6 * cs;
            ctx.textAlign = left ? 'right' : 'left';
            ctx.fillStyle = 'rgba(18,20,27,0.8)';
            ctx.fillRect(left ? tx - tw - 4 * cs : tx - 4 * cs, y - 18 * cs, tw + 8 * cs, 17 * cs);
            ctx.fillStyle = '#e8eaf0';
            const x0 = left ? tx - tw : tx; // left edge of the text
            ctx.textAlign = 'left';
            ctx.fillText(c.chord.symbol, x0, y - 3 * cs);
            if (num) {
              ctx.font = `600 ${10.5 * ui * txt}px Georgia, "Times New Roman", serif`;
              ctx.fillStyle = '#ffc08f';
              ctx.fillText(num, x0 + sw + 6 * cs, y - 3.5 * cs);
              ctx.font = `600 ${12 * ui * txt}px ${FONT}`;
            }
          }
        }
        // "Fin." falls in just after the last note, like the end of a printed score
        const yEnd = yOf(S.song.duration + 0.25 * tempo);
        if (yEnd > -60 && yEnd < kbTop + 60) {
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
        ctx.restore();
      }

      // Hit line
      ctx.fillStyle = S.waiting ? `rgba(79,157,255,${0.55 + 0.45 * pulse})` : 'rgba(79,157,255,0.6)';
      ctx.fillRect(0, kbTop - 3 * ui, W, 3 * ui);

      // Keyboard state: which keys are sounding / targeted / pressed
      const sounding = new Map();
      if (S.song) {
        for (const n of S.song.notes) {
          if (n.start > t) break;
          if (t < n.start + n.dur && (!S.isActive(n) || n.hit || S.mode === 'listen')) sounding.set(n.midi, n.hand);
        }
      }
      const targets = new Map();
      const near = step && S.mode !== 'listen' && (step.time - t) / tempo < 0.6;
      if (near) for (const n of step.notes) if (!n.hit) targets.set(n.midi, n.hand);

      const keyColor = (m, k) => {
        const fx = S.keyFx.get(m);
        if (fx && fx.until > nowMs) return COLORS[fx.kind];
        const held = S.held.get(m);
        if (held !== undefined) return COLORS[held];
        if (targets.has(m)) return COLORS[targets.get(m) + (k.black ? '' : 'light')];
        if (sounding.has(m)) return COLORS[sounding.get(m)];
        return k.black ? '#1a1c22' : '#f4f4f1';
      };

      const labelSize = (big) => Math.max(8, Math.min((big ? 15 : 11) * ui * txt, geo.ww * (big ? 0.55 : 0.42)));
      for (const pass of [false, true]) {
        for (let m = geo.lo; m <= geo.hi; m++) {
          const k = keys[m];
          if (!k || k.black !== pass) continue;
          const h = k.black ? kbH * 0.62 : kbH;
          ctx.fillStyle = keyColor(m, k);
          if (k.black) { roundRect(k.x, kbTop, k.w, h, 3 * ui); ctx.fill(); }
          else ctx.fillRect(k.x + 0.5 * ui, kbTop, k.w - ui, h);
          if (targets.has(m)) {
            ctx.lineWidth = 2 + pulse * 2;
            ctx.strokeStyle = COLORS[targets.get(m) + 'dark'];
            ctx.strokeRect(k.x + 2, kbTop + 2, k.w - 4, h - 4);
          }
          // Middle C: a dark red dot, just above its "C4" label
          if (m === 60) {
            const r = Math.max(2.5, Math.min(4.5 * ui, k.w * 0.2));
            ctx.beginPath();
            ctx.arc(k.x + k.w / 2, kbTop + h - 4 * ui - labelSize(targets.has(m)) - r - 3 * ui, r, 0, Math.PI * 2);
            ctx.fillStyle = COLORS.middleC;
            ctx.fill();
          }
          // Labels: every C (when there is room), plus the keys to play next
          const isT = targets.has(m);
          const showC = !k.black && m % 12 === 0 && geo.ww >= 14;
          if (S.opts.names && (isT || showC)) {
            const label = isT ? P.noteName(m).replace(/-?\d+$/, '') : P.noteName(m);
            ctx.fillStyle = k.black ? '#fff' : isT ? COLORS[targets.get(m) + 'dark'] : '#8a8f9c';
            ctx.font = `${isT ? 700 : 500} ${labelSize(isT)}px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(label, k.x + k.w / 2, kbTop + h - 4 * ui);
          }
        }
      }

      // Glow: a soft light rising off every key being played, and a bloom where it meets the hit line
      if (S.opts.glow !== false) {
        const g = glows[inVideo ? 'video' : 'screen'];
        let dt = (nowMs - g.last) / 1000;
        if (!(dt >= 0 && dt < 0.5)) dt = 0.016;
        g.last = nowMs;
        const lit = new Map();
        for (let m = geo.lo; m <= geo.hi; m++) {
          const fx = S.keyFx.get(m);
          const held = S.held.get(m);
          const c = fx && fx.until > nowMs ? COLORS[fx.kind] : held !== undefined ? COLORS[held] : sounding.has(m) ? COLORS[sounding.get(m)] : null;
          if (c) lit.set(m, c);
        }
        for (const [m, c] of lit) {
          const cur = g.map.get(m);
          g.map.set(m, { level: Math.min(1, (cur ? cur.level : 0) + dt / 0.05), color: c }); // quick to light up
        }
        for (const [m, v] of g.map) {
          if (lit.has(m)) continue;
          v.level *= Math.exp(-dt / 0.16); // slower to fade
          if (v.level < 0.02) g.map.delete(m);
        }
        if (g.map.size) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (const [m, v] of g.map) {
            const k = keys[m];
            if (!k) continue;
            const cx = k.x + k.w / 2, a = v.level;
            // a column of light fading upward
            const rise = Math.min(90 * ui, kbTop * 0.25);
            const col = ctx.createLinearGradient(0, kbTop, 0, kbTop - rise);
            col.addColorStop(0, rgba(v.color, 0.32 * a));
            col.addColorStop(1, rgba(v.color, 0));
            const cw = k.w * 1.1;
            ctx.fillStyle = col;
            ctx.fillRect(cx - cw / 2, kbTop - rise, cw, rise);
            // a bloom on the hit line, spilling a little onto the key
            const r = Math.max(k.w * 1.6, 18 * ui);
            const bloom = ctx.createRadialGradient(cx, kbTop, 0, cx, kbTop, r);
            bloom.addColorStop(0, rgba(v.color, 0.45 * a));
            bloom.addColorStop(0.4, rgba(v.color, 0.16 * a));
            bloom.addColorStop(1, rgba(v.color, 0));
            ctx.fillStyle = bloom;
            ctx.fillRect(cx - r, kbTop - r, r * 2, r * 2);
          }
          ctx.restore();
        }
      }

      if (barH) drawLyrics(S, barTop, big);
    },
  };
})();
