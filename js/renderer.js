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
  // The look of the falling notes. The app's own screen always uses CLASSIC; a video can pick its own
  // (video-studio.js). CLASSIC draws exactly what the app always drew.
  const CLASSIC = {
    colorMode: 'hand', right: '#4f9dff', left: '#ff9a4d', melody: '#b98cff', single: '#4f9dff',
    bg: 'solid', bg1: '#12141b', bg2: '#12141b', dim: 55, image: null,
    shape: 'rounded', shaded: false, outline: true, noteGlow: 0,
    keyGlow: 100, sparks: 0, lanes: true, bars: true, keyShade: 0, vignette: false,
    keyType: 'modern', keyWhite: '#f4f4f1', keyBlack: '#1a1c22',
  };
  let sty = CLASSIC;
  let ink = '255,255,255'; // lines and text drawn on the background: white on a dark one, dark on a light one
  let finInk = '232,234,240';
  const toRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (hex, to, f) => {
    const a = toRgb(hex), b = toRgb(to);
    return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * f).toString(16).padStart(2, '0')).join('');
  };
  const lum = (hex) => { const [r, g, b] = toRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
  // A note colour with its lighter and darker partners (the classic blue and orange keep their own)
  const palCache = new Map();
  function pal(hex) {
    if (hex === COLORS.R) return { base: COLORS.R, light: COLORS.Rlight, dark: COLORS.Rdark };
    if (hex === COLORS.L) return { base: COLORS.L, light: COLORS.Llight, dark: COLORS.Ldark };
    let p = palCache.get(hex);
    if (!p) palCache.set(hex, (p = { base: hex, light: mix(hex, '#ffffff', 0.55), dark: mix(hex, '#000000', 0.55) }));
    return p;
  }
  // Rainbow: red at the bottom of the keyboard through to violet at the top
  const RAINBOW = [];
  for (let m = 0; m < 128; m++) {
    const h = Math.max(0, Math.min(1, (m - 21) / 87)) * 290, s = 0.85, l = 0.6;
    const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    RAINBOW[m] = '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  // The keyboard's colours, from the usual light keys (0) to dark grey keys (100)
  // (white and black: the keys' own colours, if the look picks some)
  function keyColors(shade, white, black) {
    const f = Math.max(0, Math.min(100, shade || 0)) / 100;
    const w = /^#[0-9a-f]{6}$/i.test(white || '') ? white : '#f4f4f1', b = /^#[0-9a-f]{6}$/i.test(black || '') ? black : '#1a1c22';
    if (!f) return { white: w, black: b, gap: '#12141b' };
    return { white: mix(w, '#2a2e39', f), black: mix(b, '#0b0c10', f), gap: mix('#12141b', '#050608', f) };
  }
  let kc = keyColors(0);
  // Kinds of keyboard for a video: modern (the app's own), short (shorter keys, more room for the notes),
  // 3d (shaded keys with a front lip, under a strip of felt) and old (ivory and ebony under a wooden rail)
  const KEY_TYPES = ['modern', 'short', '3d', 'old'];
  const railOf = (type, kbH) => (type === 'old' ? Math.max(4, Math.round(kbH * 0.065)) : type === '3d' ? Math.max(3, Math.round(kbH * 0.05)) : 0);
  const hash01 = (m) => { const x = Math.sin(m * 12.9898) * 43758.5453; return x - Math.floor(x); };
  const colorOf = (midi, hand) => (sty.colorMode === 'rainbow' ? RAINBOW[midi] : sty.colorMode === 'single' ? sty.single : hand === 'L' ? sty.left : P.isMelody(hand) ? melodyColor(hand) : sty.right);
  // a song's other instruments: the first in the look's melody colour, the rest in colours of their own
  const MORE = ['#3fd9a0', '#ffd24d', '#ff6f91', '#7fd4ff', '#c8e65a', '#ff9de2'];
  function melodyColor(hand) {
    const k = hand === 'M' ? 0 : parseInt(hand.slice(1), 10) - 1;
    return k ? MORE[(k - 1) % MORE.length] : sty.melody || '#b98cff';
  }
  const accentOf = () => (sty.colorMode === 'single' ? sty.single : sty.colorMode === 'rainbow' ? '#ffffff' : sty.right);
  function useStyle(o) {
    sty = o ? Object.assign({}, CLASSIC, o) : CLASSIC;
    kc = keyColors(sty.keyShade, sty.keyWhite, sty.keyBlack);
    const light = sty.bg !== 'picture' && lum(mix(sty.bg1, sty.bg === 'gradient' ? sty.bg2 : sty.bg1, 0.5)) > 0.55;
    ink = light ? '0,0,0' : '255,255,255';
    finInk = light ? '40,44,54' : '232,234,240';
  }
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
    const kbH = Math.max(80 * ui, Math.min(170 * ui, H * 0.26)) * (sty.keyType === 'short' ? 0.62 : 1);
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

  // The strip above the keys: felt (3d), or a wooden rail with a line of red felt under it (old)
  function drawRail(type, top, h) {
    if (type === 'old') {
      const g = ctx.createLinearGradient(0, top, 0, top + h);
      g.addColorStop(0, '#6b4528'); g.addColorStop(0.55, '#4a2d18'); g.addColorStop(1, '#2e1b0e');
      ctx.fillStyle = g;
      ctx.fillRect(0, top, W, h);
      // a little grain
      ctx.fillStyle = 'rgba(0,0,0,0.13)';
      for (let i = 0; i < 2; i++) ctx.fillRect(0, top + h * (0.25 + i * 0.25), W, Math.max(1, ui * 0.6));
      ctx.fillStyle = 'rgba(255,220,170,0.18)';
      ctx.fillRect(0, top, W, Math.max(1, ui));
      ctx.fillStyle = '#7a1420';
      ctx.fillRect(0, top + h - Math.max(2, h * 0.28), W, Math.max(2, h * 0.28));
    } else {
      ctx.fillStyle = '#5c111b';
      ctx.fillRect(0, top, W, h);
    }
  }
  // A key with some depth: a white key's front lip and a black key's sloping front and lit top.
  // lit: played (its colour is the note's), so its own wear and tint don't show
  // down: pressed, so it sits lower than its neighbours: less of its front shows, and it falls into shadow
  function drawShapedKey(type, m, k, top, h, col, lit, down) {
    const old = type === 'old';
    if (!k.black) {
      const x = k.x + 0.5 * ui, w = k.w - ui, lip = h * 0.07 * (down ? 0.3 : 1);
      let face = col;
      if (old && !lit) face = mix(col, '#d6bf8e', 0.1 + hash01(m) * 0.4); // (each ivory yellowed its own way)
      ctx.fillStyle = face;
      roundRect(x, top - 2 * ui, w, h + 2 * ui, 3 * ui);
      ctx.fill();
      // shadow under the black keys and the rail, fading down the key
      const g = ctx.createLinearGradient(0, top, 0, top + h);
      g.addColorStop(0, `rgba(0,0,0,${old ? 0.22 : 0.16})`);
      g.addColorStop(0.18, 'rgba(0,0,0,0)');
      g.addColorStop(0.8, 'rgba(255,255,255,0)');
      g.addColorStop(1, `rgba(255,255,255,${old ? 0.05 : 0.1})`);
      ctx.fillStyle = g;
      ctx.fillRect(x, top, w, h - lip);
      // the front edge
      ctx.fillStyle = mix(face, '#000000', old ? 0.28 : 0.2);
      roundRect(x, top + h - lip, w, lip, 3 * ui);
      ctx.fill();
      if (!down) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(x + 1 * ui, top + h - lip, w - 2 * ui, Math.max(1, ui * 0.8));
      } else {
        // sunk: a deeper shadow at the back, and the edges of the keys either side standing above it
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        ctx.fillRect(x, top, w, h);
        const sg = ctx.createLinearGradient(0, top, 0, top + h * 0.4);
        sg.addColorStop(0, 'rgba(0,0,0,0.45)');
        sg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sg;
        ctx.fillRect(x, top, w, h * 0.4);
        const ew = Math.max(2 * ui, w * 0.1);
        for (const [ex, dir] of [[x, 1], [x + w - ew, -1]]) {
          const eg = ctx.createLinearGradient(ex + (dir > 0 ? 0 : ew), 0, ex + (dir > 0 ? ew : 0), 0);
          eg.addColorStop(0, 'rgba(0,0,0,0.38)');
          eg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = eg;
          ctx.fillRect(ex, top, ew, h);
        }
      }
      return;
    }
    // black key: its body, the sloping front at the bottom and a lit top
    // (pressed, its top slides down into the keyboard and only a sliver of its front shows)
    const front = h * (down ? 0.04 : 0.13), drop = down ? h * 0.1 : 0;
    ctx.fillStyle = mix(col, '#000000', down ? 0.5 : 0.35);
    roundRect(k.x, top, k.w, h, 3 * ui);
    ctx.fill();
    const inset = k.w * (down ? 0.09 : 0.12);
    const tg = ctx.createLinearGradient(0, top + drop, 0, top + h - front);
    tg.addColorStop(0, down ? mix(col, '#000000', 0.25) : mix(col, '#ffffff', lit ? 0.05 : old ? 0.1 : 0.14));
    tg.addColorStop(1, col);
    ctx.fillStyle = tg;
    roundRect(k.x + inset, top + drop, k.w - inset * 2, h - front - drop, 2 * ui);
    ctx.fill();
    if (!down) {
      ctx.fillStyle = `rgba(255,255,255,${old ? 0.1 : 0.16})`;
      ctx.fillRect(k.x + inset + 1 * ui, top + h - front - Math.max(1, ui), k.w - inset * 2 - 2 * ui, Math.max(1, ui));
    }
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

  // The background above the keys: a colour, a top-to-bottom gradient, or a picture (darkened so the notes stand out)
  function drawBg(top) {
    if (sty.bg === 'gradient') {
      const gr = ctx.createLinearGradient(0, 0, 0, top);
      gr.addColorStop(0, sty.bg1);
      gr.addColorStop(1, sty.bg2);
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    ctx.fillStyle = sty.bg1;
    ctx.fillRect(0, 0, W, H);
    const img = sty.bg === 'picture' && sty.image;
    if (img && img.width) {
      const sc = Math.max(W / img.width, top / img.height); // cover the whole area, cropping what spills over
      const iw = img.width * sc, ih = img.height * sc;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, top);
      ctx.clip();
      ctx.drawImage(img, (W - iw) / 2, (top - ih) / 2, iw, ih);
      ctx.fillStyle = `rgba(0,0,0,${(sty.dim || 0) / 100})`;
      ctx.fillRect(0, 0, W, top);
      ctx.restore();
    }
  }

  // Sparks flying up off the keys being played. g: that canvas's glow state (keeps the sparks between frames)
  function drawSparks(g, lit, fresh, dt, keys, kbTop) {
    const amt = sty.sparks / 100;
    const ps = g.parts || (g.parts = []);
    let seed = g.seed || 12345;
    const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (const [m, c] of lit) {
      const k = keys[m];
      if (!k) continue;
      const want = (fresh.has(m) ? 14 : 0) * amt + dt * 45 * amt; // a burst as the key goes down, then a trickle
      let n = Math.floor(want);
      if (rnd() < want - n) n++;
      for (let i = 0; i < n && ps.length < 3000; i++) {
        ps.push({
          x: k.x + k.w * rnd(), y: kbTop - 2 * ui, c,
          vx: (rnd() - 0.5) * 110 * ui, vy: -(90 + rnd() * (180 + 260 * amt)) * ui,
          life: 0, max: 0.35 + rnd() * 0.85, r: (0.9 + rnd() * 1.9) * ui,
        });
      }
    }
    g.seed = seed;
    let j = 0;
    for (const p of ps) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 240 * ui * dt; // they slow and fall back
      if (p.life < p.max && p.y < kbTop) ps[j++] = p;
    }
    ps.length = j;
    if (!ps.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    ctx.rect(0, 0, W, kbTop);
    ctx.clip();
    for (const p of ps) {
      const a = 1 - p.life / p.max;
      ctx.fillStyle = rgba(p.c, 0.9 * a);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.6 + 0.4 * a), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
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
    partColor: (hand) => colorOf(60, hand), // (the colour of a part, for its button)
    visibleFor,
    // Draw one frame into another 2D context (used for video export). o: { width, height, scale, textScale, lyrics, style }
    drawTo(c2d, S, nowMs, o) {
      const saved = [ctx, W, H, dpr, geo, barH, ui, txt, lyricsOk];
      ctx = c2d; W = o.width; H = o.height; dpr = 1; geo = null;
      lyricsOk = !!o.lyrics; ui = o.scale || 1; txt = o.textScale || 1; inVideo = true;
      useStyle(o.style);
      try { this.draw(S, nowMs); } finally { [ctx, W, H, dpr, geo, barH, ui, txt, lyricsOk] = saved; inVideo = false; useStyle(null); }
    },
    CLASSIC,
    RAINBOW,
    keyColors,
    KEY_TYPES,
    // Forget the video's key glows and sparks (before a fresh run of frames)
    resetFx() { glows.video = { map: new Map(), last: 0 }; },

    draw(S, nowMs) {
      if (!W || !H) return;
      const big = txt > 1; // video frames: a slightly bigger lyrics bar
      // (in the app the bar is always there, words or not, so the keyboard and the Edit lyrics button keep their
      // places; a video only has it for a song with words)
      const hasLyrics = lyricsOk && S.song && (S.lyricEditing || (S.opts.lyrics !== false && (!inVideo || (S.song.lyrics && S.song.lyrics.length))));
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
      drawBg(kbTop);

      // Lane guides: a line at every C, a faint band on black-key lanes, middle C lane tinted
      for (let m = geo.lo; sty.lanes && m <= geo.hi; m++) {
        const k = keys[m];
        if (!k) continue;
        if (k.black) { ctx.fillStyle = `rgba(${ink},0.018)`; ctx.fillRect(k.x, 0, k.w, kbTop); }
        else if (m % 12 === 0) {
          ctx.fillStyle = m === 60 ? 'rgba(164,22,26,0.4)' : `rgba(${ink},0.07)`;
          ctx.fillRect(Math.round(k.x), 0, Math.max(1, Math.round(ui)), kbTop);
        }
      }

      const tempo = S.tempo;
      const pps = kbTop / (visibleFor(S) * tempo); // pixels per song-second
      const t = S.time;
      const yOf = (sec) => kbTop - (sec - t) * pps;

      if (S.song && S.song.bars && sty.bars) {
        ctx.fillStyle = `rgba(${ink},0.08)`;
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
            if (S.hide && S.hide.has(n.hand)) continue; // (a part hidden completely)
            const yb = yOf(n.start), yt = yOf(n.start + n.dur);
            if (yb < 0) continue;
            const h = Math.max(6 * ui, yb - yt - 2 * ui);
            const inset = Math.min(2 * ui, k.w * 0.1);
            const x = k.x + inset, w = k.w - inset * 2;
            const active = S.isActive(n);
            if (S.ghostMine && S.ghostMine(n)) { // a ghost (Easy / Medium): just a faint outline in its hand's colour
              ctx.globalAlpha = n.start + n.dur < t ? 0.18 : 0.38;
              roundRect(x + 0.5 * ui, yb - h + 0.5 * ui, w - ui, h - ui, sty.shape === 'square' ? Math.min(1.5 * ui, w / 3) : sty.shape === 'pill' ? w / 2 : Math.min(5 * ui, w / 3));
              ctx.setLineDash([4 * ui, 3 * ui]);
              ctx.lineWidth = 1.2 * ui;
              ctx.strokeStyle = pal(colorOf(n.midi, n.hand)).base;
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.globalAlpha = 1;
              continue;
            }
            const isTarget = step && step.notes.includes(n) && !n.hit;
            // (the melody, while Karambit plays it for you: in its own colour, a little see-through)
            const mel = !active && P.isMelody(n.hand);
            const col = active || mel ? pal(colorOf(n.midi, n.hand)) : null;
            ctx.globalAlpha = active && (n.hit || n.state === 'missed') ? 0.45 : mel ? 0.62 : 1;
            roundRect(x, yb - h, w, h, sty.shape === 'square' ? Math.min(1.5 * ui, w / 3) : sty.shape === 'pill' ? w / 2 : Math.min(5 * ui, w / 3));
            if (!active && !mel) ctx.fillStyle = COLORS.other;
            else if (sty.shaded) { // darker at the top, brightest at the edge that meets the keys
              const gr = ctx.createLinearGradient(0, yb - h, 0, yb);
              gr.addColorStop(0, mix(col.base, '#000000', 0.3));
              gr.addColorStop(0.75, col.base);
              gr.addColorStop(1, col.light);
              ctx.fillStyle = gr;
            } else ctx.fillStyle = col.base;
            if (active && sty.noteGlow > 0) { ctx.shadowColor = col.base; ctx.shadowBlur = (sty.noteGlow / 100) * 26 * ui; }
            ctx.fill();
            ctx.shadowBlur = 0;
            if (active) {
              ctx.lineWidth = (isTarget ? 2 + pulse * 1.5 : 1) * ui;
              ctx.strokeStyle = isTarget ? '#ffffff' : col.dark;
              if (sty.outline || isTarget) ctx.stroke();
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
        // (it stops just above the keys and stays there once the song is over)
        const yEnd = Math.min(yOf(S.song.duration + 0.25 * tempo), kbTop - 28 * ui);
        if (yEnd > -60) {
          const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
          grad.addColorStop(0, `rgba(${finInk},0)`);
          grad.addColorStop(0.5, `rgba(${finInk},0.55)`);
          grad.addColorStop(1, `rgba(${finInk},0)`);
          ctx.fillStyle = grad;
          ctx.fillRect(W * 0.2, Math.round(yEnd), W * 0.6, Math.max(1, Math.round(ui)));
          ctx.font = `italic 600 ${Math.max(22, Math.min(40 * ui, W / 30))}px Georgia, "Times New Roman", serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = `rgb(${finInk})`;
          ctx.fillText('Fin.', W / 2, yEnd - 8 * ui);
        }
        ctx.restore();
      }

      // Hit line
      ctx.fillStyle = S.waiting ? `rgba(79,157,255,${0.55 + 0.45 * pulse})` : rgba(accentOf(), 0.6);
      ctx.fillRect(0, kbTop - 3 * ui, W, 3 * ui);

      // Keyboard state: which keys are sounding / targeted / pressed
      const sounding = new Map();
      if (S.song) {
        for (const n of S.song.notes) {
          if (n.start > t) break;
          if (S.ghostMine && S.ghostMine(n) && !S.opts.ghostVol) continue; // (a silent ghost)
          if (S.hide && S.hide.has(n.hand)) continue;
          if (t < n.start + n.dur && (!S.isActive(n) || n.hit || S.mode === 'listen')) sounding.set(n.midi, colorOf(n.midi, n.hand));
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
        if (sounding.has(m)) return sounding.get(m);
        return k.black ? kc.black : kc.white;
      };
      // (the gaps between the white keys)
      ctx.fillStyle = kc.gap;
      ctx.fillRect(0, kbTop, W, kbH);
      const type = KEY_TYPES.includes(sty.keyType) ? sty.keyType : 'modern';
      const rail = railOf(type, kbH);
      const kTop = kbTop + rail, keyH = kbH - rail;
      if (rail) drawRail(type, kbTop, rail);

      const labelSize = (big) => Math.max(8, Math.min((big ? 15 : 11) * ui * txt, geo.ww * (big ? 0.55 : 0.42)));
      for (const pass of [false, true]) {
        for (let m = geo.lo; m <= geo.hi; m++) {
          const k = keys[m];
          if (!k || k.black !== pass) continue;
          const h = k.black ? keyH * 0.62 : keyH;
          const col = keyColor(m, k);
          if (type === 'modern' || type === 'short') {
            ctx.fillStyle = col;
            if (k.black) { roundRect(k.x, kTop, k.w, h, 3 * ui); ctx.fill(); }
            else ctx.fillRect(k.x + 0.5 * ui, kTop, k.w - ui, h);
          } else {
            // (pressed: played, or sounding; a key that's only next to play isn't down yet)
            const fx = S.keyFx.get(m);
            const down = (fx && fx.until > nowMs) || S.held.has(m) || sounding.has(m);
            drawShapedKey(type, m, k, kTop, h, col, col !== (k.black ? kc.black : kc.white), down);
          }
          if (targets.has(m)) {
            ctx.lineWidth = 2 + pulse * 2;
            ctx.strokeStyle = COLORS[targets.get(m) + 'dark'];
            ctx.strokeRect(k.x + 2, kTop + 2, k.w - 4, h - 4);
          }
          // Middle C: a dark red dot, just above its "C4" label
          if (m === 60) {
            const r = Math.max(2.5, Math.min(4.5 * ui, k.w * 0.2));
            ctx.beginPath();
            ctx.arc(k.x + k.w / 2, kTop + h - 4 * ui - labelSize(targets.has(m)) - r - 3 * ui - (type === '3d' || type === 'old' ? h * 0.07 : 0), r, 0, Math.PI * 2);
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
            ctx.fillText(label, k.x + k.w / 2, kTop + h - 4 * ui - (type === '3d' || type === 'old' ? h * 0.07 : 0));
          }
        }
      }

      // Glow: a soft light rising off every key being played, and a bloom where it meets the hit line
      if (S.opts.glow !== false && (sty.keyGlow > 0 || sty.sparks > 0)) {
        const g = glows[inVideo ? 'video' : 'screen'];
        let dt = (nowMs - g.last) / 1000;
        if (!(dt >= 0 && dt < 0.5)) dt = 0.016;
        g.last = nowMs;
        const kg = sty.keyGlow / 100;
        const lit = new Map(), fresh = new Set();
        for (let m = geo.lo; m <= geo.hi; m++) {
          const fx = S.keyFx.get(m);
          const held = S.held.get(m);
          const c = fx && fx.until > nowMs ? COLORS[fx.kind] : held !== undefined ? COLORS[held] : sounding.has(m) ? sounding.get(m) : null;
          if (c) lit.set(m, c);
        }
        for (const [m, c] of lit) {
          const cur = g.map.get(m);
          if (!cur || cur.level < 0.35) fresh.add(m);
          g.map.set(m, { level: Math.min(1, (cur ? cur.level : 0) + dt / 0.05), color: c }); // quick to light up
        }
        if (sty.sparks > 0) drawSparks(g, lit, fresh, dt, keys, kbTop);
        for (const [m, v] of g.map) {
          if (lit.has(m)) continue;
          v.level *= Math.exp(-dt / 0.16); // slower to fade
          if (v.level < 0.02) g.map.delete(m);
        }
        if (g.map.size && kg > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (const [m, v] of g.map) {
            const k = keys[m];
            if (!k) continue;
            const cx = k.x + k.w / 2, a = v.level * kg, tall = Math.max(1, kg * kg);
            // a column of light fading upward (taller when the glow is turned up past normal)
            const rise = Math.min(90 * ui * tall, kbTop * 0.25 * tall);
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

      // Vignette: the edges of the picture fall gently into shadow
      if (sty.vignette) {
        const cy = barTop * 0.45, r0 = Math.min(W, barTop) * 0.3, r1 = Math.hypot(W, barTop) * 0.6;
        const vg = ctx.createRadialGradient(W / 2, cy, r0, W / 2, cy, r1);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.62)');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, W, barTop);
      }

      if (barH) drawLyrics(S, barTop, big);
    },
  };
})();
