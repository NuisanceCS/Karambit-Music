// Music theory > Rhythm (note values, dots, ties, triplets, time signatures, each with an example to hear) and
// Practice > Rhythm tap-along (tap a rhythm against a click; every tap is scored for timing).
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const T = P.Theory, L = T.lib;
  const { esc } = L;
  const $ = (id) => document.getElementById(id);

  // A rhythm is a list of lengths in quarter-note beats: a number is a note, a negative number a rest,
  // and a string ending in "~" a note tied into the next one (which isn't played again).
  const METERS = {
    '4/4': { beats: 4, click: 1, accents: [0], about: 'Four quarter-note beats in a bar. By far the most common: most pop, rock and hymns.' },
    '3/4': { beats: 3, click: 1, accents: [0], about: 'Three beats: strong, weak, weak. Waltzes and many folk songs.' },
    '2/4': { beats: 2, click: 1, accents: [0], about: 'Two beats: strong, weak. Marches and polkas.' },
    '6/8': { beats: 3, click: 0.5, accents: [0, 3], about: 'Six eighth notes, felt as two groups of three (ONE two three FOUR five six). Lilting: jigs, ballads, lullabies.' },
    '2/2': { beats: 4, click: 2, accents: [0], about: '"Cut time": like 4/4 but counted in two half-note beats. Feels faster and lighter.' },
  };
  const t3 = 1 / 3;
  const parse = (r) => r.map((x) => (typeof x === 'string' ? { d: parseFloat(x), tie: true } : x < 0 ? { d: -x, rest: true } : { d: x }));

  // [length in beats, note name, rest name, note glyph, rest glyph]
  const VALUES = [
    [4, 'Whole note', 'Whole rest', '𝅝', '𝄻'],
    [2, 'Half note', 'Half rest', '𝅗𝅥', '𝄼'],
    [1, 'Quarter note', 'Quarter rest', '𝅘𝅥', '𝄽'],
    [0.5, 'Eighth note', 'Eighth rest', '𝅘𝅥𝅮', '𝄾'],
    [0.25, 'Sixteenth note', 'Sixteenth rest', '𝅘𝅥𝅯', '𝄿'],
  ];
  function glyphOf(n) {
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    const tripl = near(n.d, t3) || near(n.d, 2 * t3);
    let d = tripl ? (near(n.d, t3) ? 0.5 : 1) : n.d;
    let dot = '';
    const plain = VALUES.find((v) => near(v[0], d));
    const dotted = VALUES.find((v) => near(v[0] * 1.5, d));
    const v = plain || dotted || VALUES[2];
    if (!plain && dotted) dot = '.';
    return (n.rest ? v[4] : v[3]) + dot;
  }

  // Count syllables ("1 & 2 &", "1 e & a", "1 trip let", 6/8 "1 2 3 4 5 6")
  function countAt(pos, meter) {
    const m = METERS[meter];
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    if (meter === '6/8') { const e = pos / 0.5; return near(e, Math.round(e)) ? String((Math.round(e) % 6) + 1) : '&'; }
    const unit = meter === '2/2' ? 2 : 1;
    const b = pos / unit, whole = Math.floor(b + 1e-6), f = b - whole;
    const n = String((whole % (m.beats / (meter === '2/2' ? 2 : 1))) + 1);
    if (near(f, 0)) return n;
    if (near(f, 0.5)) return '&';
    if (near(f, 0.25)) return 'e';
    if (near(f, 0.75)) return 'a';
    if (near(f, t3)) return 'trip';
    if (near(f, 2 * t3)) return 'let';
    return '·';
  }

  // The rhythm drawn as a strip of boxes, each as long as its note, with the count under it.
  // Each note box gets data-i (for lighting up while it plays).
  function strip(rhythm, meter, id) {
    const notes = parse(rhythm);
    const total = notes.reduce((a, n) => a + n.d, 0);
    const barLen = METERS[meter].beats;
    let pos = 0, h = `<div class="th-strip" id="${id || ''}">`;
    for (let b = barLen; b < total - 1e-6; b += barLen) h += `<span class="th-barline" style="left:${(b / total) * 100}%"></span>`;
    notes.forEach((n, i) => {
      const tiedFrom = i > 0 && notes[i - 1].tie;
      h += `<span class="th-cell${n.rest ? ' rest' : ''}${tiedFrom ? ' tied' : ''}" data-i="${i}" style="left:${(pos / total) * 100}%;width:${(n.d / total) * 100}%">
        <span class="g">${glyphOf(n)}${n.tie ? '<span class="tie">‿</span>' : ''}</span><span class="c">${n.rest ? `(${countAt(pos, meter)})` : countAt(pos, meter)}</span></span>`;
      pos += n.d;
    });
    return h + '<span class="th-head-line"></span></div>';
  }

  // Play a rhythm: one bar of clicks to count you in, then the rhythm with the click going on underneath.
  let timers = [], raf = 0, playing = null;
  function stop() {
    timers.forEach(clearTimeout);
    timers = [];
    cancelAnimationFrame(raf);
    if (playing) { P.Synth.stopAll(); playing = null; }
    document.querySelectorAll('#thBody .th-cell.on, #thBody .playing').forEach((el) => el.classList.remove('on', 'playing'));
    document.querySelectorAll('#thBody .th-head-line').forEach((el) => (el.style.opacity = 0));
  }
  function schedule(rhythm, meter, bpm, { sound = true, countIn = true, stripEl, onEnd } = {}) {
    const ctx = P.Synth.ensure();
    const m = METERS[meter];
    const spb = 60 / bpm; // seconds per quarter note
    const notes = parse(rhythm);
    const total = notes.reduce((a, n) => a + n.d, 0);
    const lead = countIn ? m.beats : 0;
    const t0 = ctx.currentTime + 0.12;
    const lat = ctx.outputLatency || ctx.baseLatency || 0;
    const perf0 = performance.now() / 1000 + 0.12 + lat + lead * spb; // when the rhythm itself starts, on the performance clock
    // clicks
    const clicksPerBar = Math.round(m.beats / m.click);
    for (let k = 0; k * m.click < lead + total - 1e-6; k++) {
      P.Synth.click(m.accents.includes(k % clicksPerBar), t0 + k * m.click * spb);
    }
    // notes and their boxes lighting up
    let pos = 0;
    notes.forEach((n, i) => {
      const at = t0 + (lead + pos) * spb;
      const tiedFrom = i > 0 && notes[i - 1].tie;
      if (sound && !n.rest && !tiedFrom) {
        let len = n.d;
        for (let j = i; notes[j] && notes[j].tie && notes[j + 1]; j++) len += notes[j + 1].d;
        P.Synth.play(72, Math.max(0.08, len * spb * 0.9), 84, at);
      }
      if (stripEl) {
        const cell = stripEl.querySelector(`[data-i="${i}"]`);
        timers.push(setTimeout(() => { stripEl.querySelectorAll('.th-cell.on').forEach((c) => c.classList.remove('on')); cell && cell.classList.add('on'); }, (at - ctx.currentTime + lat) * 1000));
      }
      pos += n.d;
    });
    const end = (lead + total) * spb + 0.12 + lat;
    timers.push(setTimeout(() => { stripEl && stripEl.querySelectorAll('.th-cell.on').forEach((c) => c.classList.remove('on')); onEnd && onEnd(); }, end * 1000 + 150));
    // the moving line
    if (stripEl) {
      const line = stripEl.querySelector('.th-head-line');
      const tick = () => {
        const x = (performance.now() / 1000 - perf0) / (total * spb);
        line.style.opacity = x >= 0 && x <= 1 ? 1 : 0;
        line.style.left = Math.max(0, Math.min(1, x)) * 100 + '%';
        if (x <= 1.02) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    return { perf0, spb, total, notes };
  }

  // ================================================================ Rhythm (reference)
  const EXAMPLES = {
    whole: [[4, 4], '4/4'], half: [[2, 2, 2, 2], '4/4'], quarter: [[1, 1, 1, 1, 1, 1, 1, 1], '4/4'],
    eighth: [[0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], '4/4'], sixteenth: [Array(16).fill(0.25), '4/4'],
    rests: [[1, -1, 1, -1, -2, 1, 1], '4/4'],
    dothalf: [[3, 1, 3, 1], '4/4'], dotq: [[1.5, 0.5, 1, 1, 1.5, 0.5, 2], '4/4'], tie: [['2~', 1, 1, '1~', 1, 2], '4/4'],
    triplet: [[t3, t3, t3, 1, t3, t3, t3, 1], '4/4'], sync: [[0.5, 1, 1, 1, 0.5, 0.5, 1, 0.5, 2], '4/4'],
    m44: [[1, 1, 0.5, 0.5, 1, 2, 2], '4/4'], m34: [[2, 1, 1, 1, 1, 3], '3/4'], m24: [[1, 1, 0.5, 0.5, 1], '2/4'],
    m68: [[1, 0.5, 1, 0.5, 1.5, 1.5], '6/8'], m22: [[2, 2, 1, 1, 2], '2/2'],
  };
  const exBtn = (id, label = '▶ Hear it') => `<button class="th-mini" data-rex="${id}">${label}</button>`;
  const exBlock = (id, text) => `<div class="th-rex"><div class="th-rex-head"><span class="th-dim">${text}</span>${exBtn(id)}</div>${strip(EXAMPLES[id][0], EXAMPLES[id][1], 'rx-' + id)}</div>`;

  function renderRhythm() {
    return `<div class="th-explain th-narrow"><h3>Rhythm</h3>
        <p>Rhythm is <b>when</b> notes happen and <b>how long</b> they last, measured in <b>beats</b>: the steady pulse you'd tap your foot to. Every example below counts you in with one bar of clicks, then plays. Count out loud with it: the counts are written under each note.</p></div>
      <h4 class="th-h">How long notes and rests last</h4>
      <div class="th-values">${VALUES.map(([d, n, r, g, rg]) => `<div class="th-value">
        <span class="th-big-g">${g}</span><span class="th-big-g rest">${rg}</span>
        <div><b>${n}</b> <span class="th-dim">and ${r.toLowerCase()}</span><div class="th-dim">${d >= 1 ? d + ' beat' + (d > 1 ? 's' : '') : d === 0.5 ? 'half a beat' : 'a quarter of a beat'} in 4/4 · ${{ 4: 'count 1 2 3 4', 2: 'count 1 2', 1: 'count 1', 0.5: 'count 1 &', 0.25: 'count 1 e & a' }[d]}</div></div>
        ${exBtn({ 4: 'whole', 2: 'half', 1: 'quarter', 0.5: 'eighth', 0.25: 'sixteenth' }[d])}</div>`).join('')}</div>
      <p class="th-dim">Each one is half as long as the one above. A <b>rest</b> is a silence of the same length: keep counting through it.</p>
      ${exBlock('rests', 'Notes and rests together: the counts in brackets are silent.')}
      <h4 class="th-h">Dots and ties</h4>
      <p class="th-dim">A <b>dot</b> after a note makes it half as long again: a dotted half note is 2 + 1 = 3 beats, a dotted quarter is 1 + ½ = 1½. A <b>tie</b> (a curve between two of the same note) joins them into one long note: play the first and hold through the second.</p>
      ${exBlock('dothalf', 'Dotted half notes: 3 beats each.')}
      ${exBlock('dotq', 'Dotted quarter + eighth: a long-short skip. Very common.')}
      ${exBlock('tie', 'Ties: the second note of each pair is held, not played again.')}
      <h4 class="th-h">Triplets and syncopation</h4>
      <p class="th-dim">A <b>triplet</b> squeezes three notes into the time of two (marked with a little 3). Say "1-trip-let". <b>Syncopation</b> puts notes between the beats instead of on them, so the rhythm pushes against the pulse. It's what makes music feel funky.</p>
      ${exBlock('triplet', 'Eighth-note triplets: three even notes per beat.')}
      ${exBlock('sync', 'Syncopated: notes land on the "&"s and are held over the beat.')}
      <h4 class="th-h">Time signatures</h4>
      <p class="th-dim">The two numbers at the start of the music. <b>Top</b>: how many beats in a bar. <b>Bottom</b>: which note gets one beat (4 = quarter note, 8 = eighth note, 2 = half note). The first beat of each bar is the strongest: listen for the higher click.</p>
      <div class="th-meters">${Object.entries(METERS).map(([k, m]) => `<div class="th-meter">
        <div class="th-meter-head"><span class="th-timesig"><b>${k.split('/')[0]}</b><b>${k.split('/')[1]}</b></span><span class="th-dim">${esc(m.about)}</span>${exBtn('m' + k.replace('/', ''))}</div>
        ${strip(EXAMPLES['m' + k.replace('/', '')][0], k, 'rx-m' + k.replace('/', ''))}</div>`).join('')}</div>
      <p class="th-dim">Ready to try it yourself? <a href="#" data-go="tap">Rhythm tap-along →</a></p>`;
  }

  T.addTab('rhythm', {
    render: renderRhythm,
    leave: stop,
    click(e, t) {
      if (!t || !t.dataset.rex) return false;
      stop();
      const [r, meter] = EXAMPLES[t.dataset.rex];
      t.classList.add('playing');
      playing = schedule(r, meter, meter === '6/8' ? 100 : 84, { stripEl: $('rx-' + t.dataset.rex), onEnd: () => t.classList.remove('playing') });
      return true;
    },
  });

  // ================================================================ Rhythm tap-along
  const EXERCISES = [
    ['Steady quarter notes', '4/4', [1, 1, 1, 1, 1, 1, 1, 1]],
    ['Halves and quarters', '4/4', [2, 1, 1, 1, 1, 2]],
    ['With rests', '4/4', [1, -1, 1, -1, 1, 1, -1, 1]],
    ['Eighth notes', '4/4', [0.5, 0.5, 1, 0.5, 0.5, 1, 1, 0.5, 0.5, 2]],
    ['Dotted quarter', '4/4', [1.5, 0.5, 1, 1, 1.5, 0.5, 2]],
    ['Off the beat', '4/4', [-0.5, 0.5, -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, 1, 1, 1, -1]],
    ['Syncopation', '4/4', [0.5, 1, 1, 1, 0.5, 0.5, 1, 0.5, 2]],
    ['Sixteenth notes', '4/4', [0.25, 0.25, 0.5, 0.25, 0.25, 0.5, 1, 1, 0.5, 0.25, 0.25, 1, 0.25, 0.25, 0.25, 0.25, 1]],
    ['Triplets', '4/4', [t3, t3, t3, 1, t3, t3, t3, 1, 1, t3, t3, t3, 2]],
    ['Waltz', '3/4', [2, 1, 1, 1, 1, 1, 0.5, 0.5, 1, 3]],
    ['Jig in 6/8', '6/8', [1, 0.5, 1, 0.5, 1.5, 1.5, 1, 0.5, 1, 0.5, 3]],
    ['Ties across the beat', '4/4', [1, '1.5~', 0.5, 1, 0.5, 1, '0.5~', 2]],
  ];
  const tapOpts = Object.assign({ ex: 0, bpm: 80, hear: true }, (() => { try { return JSON.parse(localStorage.getItem('keyfall.tap') || '{}'); } catch (e) { return {}; } })());
  const saveTap = () => localStorage.setItem('keyfall.tap', JSON.stringify(tapOpts));
  let run = null; // { perf0, spb, total, targets: [{t, hit}], taps: [{t, err, kind}], done }
  let lastResult = null;

  function targetsOf(rhythm) {
    const notes = parse(rhythm);
    const out = [];
    let pos = 0;
    notes.forEach((n, i) => { if (!n.rest && !(i > 0 && notes[i - 1].tie)) out.push({ pos, hit: null }); pos += n.d; });
    return out;
  }

  function renderTap() {
    const [name, meter, rhythm] = EXERCISES[tapOpts.ex] || EXERCISES[0];
    const res = lastResult;
    return `<div class="th-explain th-narrow"><h3>Rhythm tap-along</h3>
        <p>Press <b>Start</b>: you'll hear one bar of clicks, then tap the rhythm. Tap with the <b>space bar</b>, by clicking the big pad, or by playing any key on your piano (a MIDI keyboard is the most exact; through the microphone it's a little slower to notice).</p></div>
      <div class="th-bar"><span class="th-dim th-lbl">Exercise</span><div class="th-chips">${EXERCISES.map((x, i) => `<button data-tex="${i}" class="${i === tapOpts.ex ? 'on' : ''}">${i + 1}. ${esc(x[0])}</button>`).join('')}</div></div>
      <div class="th-bar"><label class="th-range">Speed <input type="range" id="tapBpm" min="50" max="140" step="2" value="${tapOpts.bpm}"><b id="tapBpmOut">${tapOpts.bpm}</b> beats per minute</label>
        <label class="th-check"><input type="checkbox" id="tapHear" ${tapOpts.hear ? 'checked' : ''}> Play the rhythm with me</label></div>
      <div class="th-tap">
        <div class="th-rex-head"><span><b>${esc(name)}</b> <span class="th-dim">in ${meter}</span></span>
          <span><button class="th-mini" data-tlisten="1">▶ Listen first</button> <button class="th-play" data-tstart="1">${run && !run.done ? '■ Stop' : res ? '↻ Again' : '● Start'}</button></span></div>
        ${strip(rhythm, meter, 'tapStrip')}
        <div class="th-tapmarks" id="tapMarks">${res ? res.marks : ''}</div>
        <button class="th-pad" id="tapPad">${run && !run.done ? 'Tap!' : 'Tap here, press Space, or play a key'}</button>
        <div class="th-tap-result" id="tapResult">${res ? res.html : ''}</div>
      </div>`;
  }

  function tap(source) {
    if (!run || run.done) return;
    const pad = $('tapPad');
    if (pad) { pad.classList.remove('hit'); void pad.offsetWidth; pad.classList.add('hit'); }
    let t = performance.now() / 1000 - run.perf0; // seconds after the rhythm started
    if (source === 'mic' || source === 'mic-any') t -= 0.1; // the microphone hears a note about a tenth of a second late
    const beat = t / run.spb;
    if (beat < -0.6) return; // still in the count-in
    // the nearest target not yet tapped
    let best = null;
    for (const tg of run.targets) {
      if (tg.hit) continue;
      const err = (beat - tg.pos) * run.spb;
      if (Math.abs(err) < 0.22 && (!best || Math.abs(err) < Math.abs(best.err))) best = { tg, err };
    }
    const mark = { pos: beat, kind: 'extra', err: 0 };
    if (best) {
      best.tg.hit = best;
      mark.err = best.err;
      const a = Math.abs(best.err);
      mark.kind = a <= 0.05 ? 'perfect' : a <= 0.1 ? 'good' : 'off';
    }
    run.taps.push(mark);
    const box = $('tapMarks');
    if (box && beat <= run.total + 0.5) box.insertAdjacentHTML('beforeend', markHtml(mark, run.total));
  }
  const markHtml = (m, total) => `<span class="th-tapmark ${m.kind}" style="left:${Math.max(0, Math.min(100, (m.pos / total) * 100))}%" title="${m.kind === 'extra' ? 'extra tap' : Math.round(m.err * 1000) + ' ms'}"></span>`;

  function finish() {
    if (!run) return;
    run.done = true;
    const hits = run.targets.filter((t) => t.hit);
    const perfect = run.taps.filter((t) => t.kind === 'perfect').length, good = run.taps.filter((t) => t.kind === 'good').length;
    const extra = run.taps.filter((t) => t.kind === 'extra').length, missed = run.targets.length - hits.length;
    const avg = hits.length ? hits.reduce((a, t) => a + t.hit.err, 0) / hits.length : 0;
    const score = Math.max(0, Math.round((100 * (perfect + good * 0.75 + (hits.length - perfect - good) * 0.4 - extra * 0.25)) / run.targets.length));
    const verdict = score >= 90 ? 'Spot on!' : score >= 75 ? 'Nice and steady.' : score >= 50 ? 'Getting there. Try it slower, or with "Play the rhythm with me".' : 'Try it slower, and count out loud.';
    const lean = Math.abs(avg) < 0.025 ? 'Right on the beat on average.' : `On average ${Math.round(Math.abs(avg) * 1000)} ms ${avg > 0 ? 'late' : 'early'}.`;
    lastResult = {
      marks: run.taps.map((m) => markHtml(m, run.total)).join(''),
      html: `<div class="th-score">${score}%</div><div><b>${verdict}</b><div class="th-dim">${perfect} perfect · ${good} good · ${hits.length - perfect - good} a bit off · ${missed} missed · ${extra} extra. ${hits.length ? lean : ''}</div>
        <div class="th-legend"><span class="th-tapmark perfect"></span>perfect <span class="th-tapmark good"></span>good <span class="th-tapmark off"></span>off <span class="th-tapmark extra"></span>extra</div></div>`,
    };
    T.render();
  }

  function startTap() {
    stop();
    const [, meter, rhythm] = EXERCISES[tapOpts.ex];
    lastResult = null;
    run = { taps: [], targets: targetsOf(rhythm), done: false };
    T.render();
    const s = schedule(rhythm, meter, tapOpts.bpm * (meter === '6/8' ? 1.25 : 1), { sound: tapOpts.hear, stripEl: $('tapStrip'), onEnd: () => setTimeout(finish, 250) });
    Object.assign(run, { perf0: s.perf0, spb: s.spb, total: s.total });
    playing = s;
  }

  T.addTab('tap', {
    render: renderTap,
    pianoKeys: true,
    leave() { stop(); run = null; },
    onNote: (midi, source) => tap(source),
    key(e) { if (e.code === 'Space') { if (!e.repeat) tap('space'); return true; } return false; },
    after() {
      const r = $('tapBpm');
      r.oninput = () => { tapOpts.bpm = +r.value; $('tapBpmOut').textContent = r.value; saveTap(); };
      $('tapHear').onchange = (e) => { tapOpts.hear = e.target.checked; saveTap(); };
      $('tapPad').onpointerdown = (e) => { e.preventDefault(); tap('pad'); };
    },
    click(e, t) {
      if (!t) return false;
      if (t.id === 'tapPad') return true;
      if (t.dataset.tex) { stop(); run = null; lastResult = null; tapOpts.ex = +t.dataset.tex; saveTap(); T.render(); return true; }
      if (t.dataset.tstart) {
        if (run && !run.done) { stop(); run = null; T.render(); } else startTap();
        return true;
      }
      if (t.dataset.tlisten) {
        stop(); run = null;
        const [, meter, rhythm] = EXERCISES[tapOpts.ex];
        t.classList.add('playing');
        playing = schedule(rhythm, meter, tapOpts.bpm * (meter === '6/8' ? 1.25 : 1), { stripEl: $('tapStrip'), onEnd: () => t.classList.remove('playing') });
        return true;
      }
      return false;
    },
  });
})();
