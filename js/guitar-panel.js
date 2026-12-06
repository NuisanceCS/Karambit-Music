// The Guitar panel: tuning and capo, frets, strum pattern, which input to listen to (a mic, or the guitar
// plugged into an audio interface or USB cable), hearing yourself through Karambit, timing, and a tuner.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const app = () => P.app;
  const st = () => P.app.state;
  let open = false, raf = 0, wired = false;
  let needle = 0, lastPitchAt = 0;
  const TUNER_NOTE = 'The tuner listens while this panel is open. Click a string to hear its note.';
  const inTune = new Map(); // string index -> { since, ok }
  const STD = () => P.Guitar.TUNINGS[0].notes;
  const noteName = (m, flats) => P.Guitar.nice(P.Guitar.pcName(m, flats)) + (Math.floor(m / 12) - 1);
  const flatsFor = (t) => t.filter((m) => [1, 3, 6, 8, 10].includes(m % 12)).length >= 3;

  function currentTuning() {
    const S = st();
    return S.gtr ? S.gtr.tuning : S.opts.gTuning || STD();
  }
  function setTuning(t) {
    const S = st();
    if (S.gtr && S.baseSong) app().setGuitar({ tuning: t });
    else { S.opts.gTuning = t; app().saveOpts(); }
    inTune.clear();
    fill();
  }

  // ---------------------------------------------------------------- show the settings
  async function fill() {
    if (!open) return;
    const S = st(), g = S.gtr, tuning = currentTuning();
    const sel = $('gpTuning');
    if (!sel.options.length) {
      for (const t of P.Guitar.TUNINGS) sel.add(new Option(t.name + '  ·  ' + P.Guitar.tuningLetters(t.notes), t.id));
      sel.add(new Option('Custom (set each string below)', 'custom'));
    }
    const known = P.Guitar.TUNINGS.find((t) => P.Guitar.sameTuning(t.notes, tuning));
    sel.value = known ? known.id : 'custom';
    $('gpCapo').textContent = g ? g.capo : 0;
    $('gpCapoDown').disabled = !g || g.capo <= 0;
    $('gpCapoUp').disabled = !g || g.capo >= 12;
    const flats = flatsFor(tuning);
    $('gpStrings').innerHTML = tuning.map((m, i) => `<div class="gp-str">
        <button data-str="${i}" data-d="1" aria-label="String ${tuning.length - i} up a half step">▲</button>
        <b style="color:${P.GuitarView.colors[(tuning.length - i - 1) % 8]}">${P.Guitar.nice(P.Guitar.pcName(m, flats))}</b><small>${noteName(m, flats)}</small>
        <button data-str="${i}" data-d="-1" aria-label="String ${tuning.length - i} down a half step">▼</button></div>`).join('');
    const file = S.baseSong && S.baseSong.guitar && S.baseSong.guitar.tuning;
    $('gpTuneNote').textContent = !S.baseSong || S.instrument !== 'guitar'
      ? 'Songs that don\'t say which tuning they use open in this one.'
      : file && !P.Guitar.sameTuning(file, tuning)
        ? `This song is written for ${P.Guitar.tuningName(file) === 'Custom' ? P.Guitar.tuningLetters(file) : P.Guitar.tuningName(file)} (${P.Guitar.tuningLetters(file)}). In this tuning Karambit has moved its notes to fit.`
        : 'Saved with this song. Changing it moves the notes to where they are in the new tuning.';
    for (const b of $('gpFrets').children) b.classList.toggle('on', +b.dataset.v === (S.opts.gFrets || 22));
    // strum patterns for this song's time signature
    const beats = S.song && S.instrument === 'guitar' ? P.GuitarView.beatAt(S, S.time).beats : 4;
    const ps = $('gpPattern');
    ps.innerHTML = '';
    if (S.baseSong && !S.baseSong.chordOnly && S.baseSong.notes.length) ps.add(new Option('As written in the tab', 'tab'));
    for (const p of P.Guitar.patternsFor(beats)) ps.add(new Option(p.name, p.id));
    ps.value = g ? g.pattern : P.Guitar.patternsFor(beats)[0].id;
    if (ps.selectedIndex < 0) ps.selectedIndex = 0;
    ps.disabled = !g;
    // inputs
    const dev = $('gpDevice');
    const list = await P.Input.listDevices().catch(() => []);
    dev.innerHTML = '';
    dev.add(new Option("Computer's default input", ''));
    list.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').forEach((d, k) => dev.add(new Option(d.label || 'Input ' + (k + 1), d.deviceId)));
    dev.value = [...dev.options].some((o) => o.value === S.opts.micDevice) ? S.opts.micDevice : '';
    for (const b of $('gpChan').children) b.classList.toggle('on', b.dataset.v === (S.opts.micChannel || 'both'));
    $('gpMonOn').checked = !!S.opts.gMonitor;
    $('gpMonOff').checked = !S.opts.gMonitor;
    $('gpMonRow').classList.toggle('off', !S.opts.gMonitor);
    for (const b of $('gpTone').children) b.classList.toggle('on', b.dataset.v === S.opts.gTone);
    $('gpMonVol').value = S.opts.gMonVol;
    leeway();
    $('gpLatency').value = S.opts.gLatency || 0;
    $('gpLatencyOut').textContent = (S.opts.gLatency > 0 ? '+' : '') + (S.opts.gLatency || 0) + ' ms';
    // tuner strings
    const capo = g ? g.capo : 0;
    $('gpTuneStrings').innerHTML = tuning.map((m, i) => `<button data-tune="${i}" title="Hear ${noteName(m + capo, flats)}"><b>${P.Guitar.nice(P.Guitar.pcName(m + capo, flats))}</b><small>${noteName(m + capo, flats)}</small></button>`).join('');
  }

  // ---------------------------------------------------------------- meters and tuner, while open
  // Tuning leeway, said three ways: cents, how much of a fret, and Hz on the lowest and highest strings
  function leeway() {
    const S = st(), c = S.opts.leeway || 40, t = currentTuning(), capo = S.gtr ? S.gtr.capo : 0;
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const off = (m) => hz(m) * (Math.pow(2, c / 1200) - 1);
    const lo = t[0] + capo, hi = t[t.length - 1] + capo;
    const fmt = (x) => (x < 10 ? x.toFixed(1) : Math.round(x));
    $('gpLeeway').value = c;
    $('gpLeewayOut').textContent = '±' + c + ' cents';
    $('gpLeewayNote').textContent = `A note can be up to ${c} cents out of tune and still count: ${c}% of the way to the next fret. ` +
      `That's ±${fmt(off(lo))} Hz on the low ${P.Guitar.pcName(lo)} string (${fmt(hz(lo))} Hz) and ±${fmt(off(hi))} Hz on the high ${P.Guitar.pcName(hi)} (${fmt(hz(hi))} Hz). ` +
      "Higher if notes you play keep missing; lower if notes you didn't mean to play count.";
  }

  function tick() {
    raf = requestAnimationFrame(tick);
    const lv = P.Input.channelLevels();
    [lv[0], lv[1]].forEach((pk, k) => {
      $('gpMeter' + (k + 1)).style.width = Math.min(100, (pk / 0.9) * 100) + '%';
      const lbl = $('gpMeter' + (k + 1) + 'Lbl');
      const txt = !P.Input.mic.on ? '' : pk > 0.97 ? 'Too loud' : pk > 0.04 ? 'Sound' : pk > 0.004 ? 'Quiet' : 'Silent';
      if (lbl.textContent !== txt) { lbl.textContent = txt; lbl.className = 'gp-ml ' + (pk > 0.97 ? 'bad' : pk > 0.04 ? 'good' : ''); }
    });
    const tuning = currentTuning(), capo = st().gtr ? st().gtr.capo : 0;
    const p = P.Input.detectPitch();
    const now = performance.now();
    if (p && p.clarity > 0.8 && p.freq > 60 && p.freq < 1100) {
      lastPitchAt = now;
      const mf = 69 + 12 * Math.log2(p.freq / 440);
      // the string it's nearest to (within 2.5 half steps), else just the nearest note
      let si = -1, bestD = 2.5;
      tuning.forEach((m, i) => { const d = Math.abs(mf - (m + capo)); if (d < bestD) { bestD = d; si = i; } });
      const target = si >= 0 ? tuning[si] + capo : Math.round(mf);
      const cents = (mf - target) * 100;
      needle += (Math.max(-50, Math.min(50, cents)) - needle) * 0.35;
      $('gpNeedle').style.left = 50 + needle + '%';
      const ok = Math.abs(cents) < 5;
      $('gpNeedle').classList.toggle('ok', ok);
      $('gpNote').textContent = P.Guitar.nice(P.Guitar.pcName(target, flatsFor(tuning)));
      $('gpNote').classList.toggle('ok', ok);
      $('gpNote').classList.remove('idle');
      $('gpHz').textContent = p.freq.toFixed(1) + ' Hz';
      $('gpCents').textContent = ok ? 'in tune' : Math.abs(cents) > 50 ? (cents < 0 ? 'tune up' : 'tune down') : Math.round(Math.abs(cents)) + ' cents ' + (cents < 0 ? 'flat' : 'sharp');
      $('gpCents').className = 'gp-cents' + (ok ? ' ok' : '');
      document.querySelectorAll('#gpTuneStrings button').forEach((b) => b.classList.toggle('now', +b.dataset.tune === si));
      if (si >= 0) {
        const s = inTune.get(si) || { since: 0, ok: false };
        if (ok) { if (!s.since) s.since = now; if (now - s.since > 450) s.ok = true; } else s.since = 0;
        inTune.set(si, s);
      }
      document.querySelectorAll('#gpTuneStrings button').forEach((b) => b.classList.toggle('ok', !!(inTune.get(+b.dataset.tune) || {}).ok));
    } else if (now - lastPitchAt > 600) {
      $('gpHz').textContent = P.Input.mic.on ? 'play one string' : 'listening is off';
      $('gpCents').textContent = '';
      $('gpNote').textContent = '–';
      $('gpNote').className = 'idle';
      $('gpNeedle').classList.remove('ok');
      document.querySelectorAll('#gpTuneStrings button.now').forEach((b) => b.classList.remove('now'));
    }
  }

  async function show() {
    open = true;
    $('gtrPanel').hidden = false;
    $('settings').hidden = true;
    if (!$('gpTicks').children.length) $('gpTicks').innerHTML = Array.from({ length: 11 }, (_, k) => `<i style="left:${k * 10}%" class="${k === 5 ? 'mid' : k % 2 ? 'small' : ''}"></i>`).join('');
    await fill();
    // the meters and tuner need to hear the guitar
    if (!P.Input.mic.on) {
      try { await app().startMic(); $('gpTunerNote').textContent = TUNER_NOTE; await fill(); } catch (err) { $('gpTunerNote').textContent = "Listening couldn't start: " + err.message; }
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function hide() {
    open = false;
    $('gtrPanel').hidden = true;
    cancelAnimationFrame(raf);
  }
  async function restartMic() {
    if (!P.Input.mic.on) return;
    app().stopMic();
    try { await app().startMic(); } catch (err) { app().showToast("Couldn't listen to that input: " + app().esc(err.message), 6000); }
    fill();
  }

  function wire() {
    if (wired) return;
    wired = true;
    $('gtrBtn').onclick = () => { $('gtrBtn').blur(); open ? hide() : show(); };
    $('gpClose').onclick = hide;
    window.addEventListener('keydown', (e) => { if (open && e.code === 'Escape') { hide(); e.stopImmediatePropagation(); } }, true);
    $('settingsBtn').addEventListener('click', () => { if (open) hide(); });
    // clicking anywhere outside the panel closes it
    document.addEventListener('pointerdown', (e) => {
      const t = e.target;
      if (open && t instanceof Element && !t.closest('#gtrPanel, #gtrBtn, .modal, .modal-box, .toast, #toast')) hide();
    }, true);
    $('gpTuning').onchange = () => {
      const v = $('gpTuning').value;
      const t = P.Guitar.TUNINGS.find((x) => x.id === v);
      if (t) setTuning(t.notes.slice());
      else fill();
    };
    $('gpStrings').onclick = (e) => {
      const b = e.target.closest('button[data-str]');
      if (!b) return;
      const t = currentTuning().slice();
      const i = +b.dataset.str;
      const lo = i ? t[i - 1] - 2 : 28, hi = i + 1 < t.length ? t[i + 1] + 2 : 72; // keep the strings roughly in order
      t[i] = Math.max(lo, Math.min(hi, t[i] + +b.dataset.d));
      setTuning(t);
    };
    const capo = (d) => { const g = st().gtr; if (g) { app().setGuitar({ capo: Math.max(0, Math.min(12, g.capo + d)) }); fill(); } };
    $('gpCapoDown').onclick = () => capo(-1);
    $('gpCapoUp').onclick = () => capo(1);
    $('gpFrets').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const S = st();
      if (S.gtr) app().setGuitar({ frets: +b.dataset.v });
      else { S.opts.gFrets = +b.dataset.v; app().saveOpts(); }
      fill();
    };
    $('gpPattern').onchange = () => app().setGuitar({ pattern: $('gpPattern').value });
    $('gpDevice').onchange = () => { st().opts.micDevice = $('gpDevice').value; app().saveOpts(); restartMic(); };
    $('gpChan').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      st().opts.micChannel = b.dataset.v;
      app().saveOpts();
      restartMic();
      fill();
    };
    const mon = () => { const S = st(); S.opts.gMonitor = $('gpMonOn').checked; app().saveOpts(); app().applyMonitor(); fill(); };
    $('gpMonOn').onchange = mon;
    $('gpMonOff').onchange = mon;
    $('gpTone').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; st().opts.gTone = b.dataset.v; app().saveOpts(); app().applyMonitor(); fill(); };
    $('gpMonVol').oninput = () => { st().opts.gMonVol = +$('gpMonVol').value; app().saveOpts(); app().applyMonitor(); };
    $('gpLeeway').oninput = () => {
      const S = st();
      S.opts.leeway = +$('gpLeeway').value;
      app().saveOpts();
      if ($('optLeeway')) $('optLeeway').value = S.opts.leeway;
      if ($('ipLeeway')) { $('ipLeeway').value = S.opts.leeway; $('ipLeewayOut').textContent = '±' + S.opts.leeway + '¢'; }
      leeway();
    };
    $('gpCalib').onclick = () => { $('gpCalib').blur(); hide(); app().startCalibration(); };
    $('gpLatency').oninput = () => {
      st().opts.gLatency = +$('gpLatency').value;
      app().saveOpts();
      $('gpLatencyOut').textContent = (st().opts.gLatency > 0 ? '+' : '') + st().opts.gLatency + ' ms';
    };
    $('gpTuneStrings').onclick = (e) => {
      const b = e.target.closest('button[data-tune]');
      if (!b) return;
      const g = st().gtr;
      P.Synth.ensure();
      P.Synth.play(currentTuning()[+b.dataset.tune] + (g ? g.capo : 0), 2.2, 90);
    };
    // sliders and lists in the panel shouldn't move through the song or play notes
    $('gtrPanel').addEventListener('keydown', (e) => { if (e.target.matches('input, select')) e.stopPropagation(); });
    navigator.mediaDevices && navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener('devicechange', () => fill());
  }

  P.GuitarPanel = { refresh: () => fill(), show, hide, get open() { return open; } };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
