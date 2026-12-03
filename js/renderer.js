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
  const VISIBLE_SECONDS = 3; // real seconds of music shown above the keyboard
  const BAR_H = 30;          // chord-name bar under the keys
  const FONT = '-apple-system, "Segoe UI", sans-serif';

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  let geo = null;

  function resize() {
    dpr = window.devicePixelRatio || 1;
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    geo = null;
  }

  function layout(lo, hi) {
    const kbH = Math.max(80, Math.min(170, H * 0.26));
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!P.isBlack(m)) whites.push(m);
    const ww = W / whites.length;
    const keys = {};
    whites.forEach((m, i) => (keys[m] = { x: i * ww, w: ww, black: false }));
    const bw = ww * 0.62;
    for (let m = lo; m <= hi; m++) {
      if (P.isBlack(m) && keys[m - 1]) keys[m] = { x: keys[m - 1].x + ww - bw / 2, w: bw, black: true };
    }
    const barTop = H - BAR_H;
    return { lo, hi, keys, kbTop: barTop - kbH, kbH, barTop, ww, W, H };
  }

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

  P.Renderer = {
    init(c) {
      canvas = c;
      ctx = c.getContext('2d');
      resize();
      new ResizeObserver(resize).observe(c);
    },
    get geometry() { return geo; },

    draw(S, nowMs) {
      if (!W || !H) return;
      if (!geo || geo.lo !== S.range.lo || geo.hi !== S.range.hi || geo.W !== W || geo.H !== H) geo = layout(S.range.lo, S.range.hi);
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
          ctx.fillRect(Math.round(k.x), 0, 1, kbTop);
        }
      }

      const tempo = S.tempo;
      const pps = kbTop / (VISIBLE_SECONDS * tempo); // pixels per song-second
      const t = S.time;
      const yOf = (sec) => kbTop - (sec - t) * pps;

      if (S.song && S.song.bars) {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        for (const b of S.song.bars) {
          const y = yOf(b);
          if (y < -2 || y > kbTop) continue;
          ctx.fillRect(0, Math.round(y), W, 1);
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
        const tMax = t + VISIBLE_SECONDS * tempo + 0.2;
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
            const h = Math.max(6, yb - yt - 2);
            const inset = Math.min(2, k.w * 0.1);
            const x = k.x + inset, w = k.w - inset * 2;
            const active = S.isActive(n);
            const isTarget = step && step.notes.includes(n) && !n.hit;
            let fill;
            if (!active) fill = COLORS.other;
            else if (n.state === 'missed') fill = 'rgba(255,92,92,0.55)';
            else fill = COLORS[n.hand];
            ctx.globalAlpha = active && n.hit ? 0.45 : 1;
            roundRect(x, yb - h, w, h, Math.min(5, w / 3));
            ctx.fillStyle = fill;
            ctx.fill();
            if (active) {
              ctx.lineWidth = isTarget ? 2 + pulse * 1.5 : 1;
              ctx.strokeStyle = isTarget ? '#ffffff' : COLORS[n.hand + 'dark'];
              ctx.stroke();
            }
            ctx.globalAlpha = 1;
            if (S.opts.names && active && w >= 12 && h >= 15) {
              ctx.fillStyle = 'rgba(8,12,24,0.85)';
              ctx.font = `600 ${Math.min(13, w * 0.6)}px ${FONT}`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(shortName(n), x + w / 2, yb - 3);
            }
          }
        }
        // Chord names next to the falling chords, so you see them coming
        if (S.opts.chords && S.chords) {
          ctx.font = `600 12px ${FONT}`;
          ctx.textBaseline = 'bottom';
          for (const c of S.chords) {
            if (c.time > tMax || c.time < t - 0.05) continue;
            const span = spanOf(c.midis, keys);
            if (!span) continue;
            const y = yOf(c.time);
            const tw = ctx.measureText(c.chord.symbol).width;
            const left = span[0] - tw - 10 > 4;
            const tx = left ? span[0] - 6 : span[1] + 6;
            ctx.textAlign = left ? 'right' : 'left';
            ctx.fillStyle = 'rgba(18,20,27,0.8)';
            ctx.fillRect(left ? tx - tw - 4 : tx - 4, y - 18, tw + 8, 17);
            ctx.fillStyle = '#e8eaf0';
            ctx.fillText(c.chord.symbol, tx, y - 3);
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
          ctx.fillRect(W * 0.2, Math.round(yEnd), W * 0.6, 1);
          ctx.font = `italic 600 ${Math.max(22, Math.min(40, W / 30))}px Georgia, "Times New Roman", serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = '#e8eaf0';
          ctx.fillText('Fin.', W / 2, yEnd - 8);
        }
        ctx.restore();
      }

      // Hit line
      ctx.fillStyle = S.waiting ? `rgba(79,157,255,${0.55 + 0.45 * pulse})` : 'rgba(79,157,255,0.6)';
      ctx.fillRect(0, kbTop - 3, W, 3);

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

      const labelSize = (big) => Math.max(8, Math.min(big ? 15 : 11, geo.ww * (big ? 0.55 : 0.42)));
      for (const pass of [false, true]) {
        for (let m = geo.lo; m <= geo.hi; m++) {
          const k = keys[m];
          if (!k || k.black !== pass) continue;
          const h = k.black ? kbH * 0.62 : kbH;
          ctx.fillStyle = keyColor(m, k);
          if (k.black) { roundRect(k.x, kbTop, k.w, h, 3); ctx.fill(); }
          else ctx.fillRect(k.x + 0.5, kbTop, k.w - 1, h);
          if (targets.has(m)) {
            ctx.lineWidth = 2 + pulse * 2;
            ctx.strokeStyle = COLORS[targets.get(m) + 'dark'];
            ctx.strokeRect(k.x + 2, kbTop + 2, k.w - 4, h - 4);
          }
          // Middle C: a dark red dot, just above its "C4" label
          if (m === 60) {
            const r = Math.max(2.5, Math.min(4.5, k.w * 0.2));
            ctx.beginPath();
            ctx.arc(k.x + k.w / 2, kbTop + h - 4 - labelSize(targets.has(m)) - r - 3, r, 0, Math.PI * 2);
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
            ctx.fillText(label, k.x + k.w / 2, kbTop + h - 4);
          }
        }
      }

      // Chord-name bar: names the chord you are about to play, right under its keys
      ctx.fillStyle = '#0d0f14';
      ctx.fillRect(0, barTop, W, BAR_H);
      ctx.fillStyle = '#2f3442';
      ctx.fillRect(0, barTop, W, 1);
      const c = S.opts.chords && S.mode !== 'listen' ? S.upcomingChord : null;
      if (c) {
        const span = spanOf(c.midis, keys);
        if (span) {
          const [x0, x1] = span;
          ctx.fillStyle = '#4f9dff';
          ctx.fillRect(x0, barTop + 3, x1 - x0, 2); // bracket under the chord's keys
          ctx.font = `700 15px ${FONT}`;
          const sym = c.chord.symbol;
          const symW = ctx.measureText(sym).width;
          ctx.font = `400 12px ${FONT}`;
          const full = c.chord.full;
          const fullW = ctx.measureText(full).width;
          const total = symW + 10 + fullW;
          let cx = (x0 + x1) / 2 - total / 2;
          cx = Math.max(6, Math.min(W - total - 6, cx));
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.font = `700 15px ${FONT}`;
          ctx.fillStyle = '#ffffff';
          ctx.fillText(sym, cx, barTop + BAR_H / 2 + 2);
          ctx.font = `400 12px ${FONT}`;
          ctx.fillStyle = '#9aa1b2';
          ctx.fillText(full, cx + symW + 10, barTop + BAR_H / 2 + 2);
        }
      }
    },
  };
})();
