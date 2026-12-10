// The input menu: the arrow beside the mic button. Which device Karambit listens to (the computer's mic, an audio
// interface, a USB guitar cable...), which of its inputs, and a level meter for each. The mic button itself says
// what it's listening to.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const st = () => P.app.state;
  let open = false, raf = 0, devices = [], wired = false;

  // "Microphone (Focusrite USB Audio)" -> "Focusrite USB Audio"; "Default - Mic (Realtek(R) Audio)" -> "Realtek Audio"
  function shortName(label) {
    let s = (label || '').replace(/^(Default|Communications)\s*-\s*/i, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
    const m = s.match(/^[^(]*\((.+)\)$/);
    if (m) s = m[1];
    return s.replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim() || 'Input';
  }
  const realDevices = () => devices.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');

  async function loadDevices() {
    devices = await P.Input.listDevices().catch(() => []);
    return devices;
  }

  // What the mic button says: off, or the device (and input) it's listening to
  async function label() {
    const S = st();
    if (!P.Input.mic.on) { $('micLbl').textContent = 'Mic off'; return; }
    if (!devices.some((d) => d.label)) await loadDevices();
    const id = P.Input.mic.deviceId || S.opts.micDevice;
    const d = realDevices().find((x) => x.deviceId === id);
    let name = d && d.label ? shortName(d.label) : 'Listening';
    if (S.opts.micChannel === '1' || S.opts.micChannel === '2') name += ' · In ' + S.opts.micChannel;
    $('micLbl').textContent = name;
    $('micBtn').title = 'Listening to ' + name + '. Click to stop listening';
  }

  // A MIDI keyboard connected: a switch to hear it through Karambit (out of the computer's headphones)
  const midiNames = () => st().midiNames || [];
  function fillMidi() {
    const names = midiNames(), on = !!st().opts.midiSound;
    $('ipMidi').hidden = !names.length;
    $('ipMidiName').textContent = names.join(', ');
    $('ipMidiSound').classList.toggle('on', on);
    $('ipMidiSound').setAttribute('aria-checked', String(on));
  }

  async function fill() {
    const S = st(), gtr = S.instrument === 'guitar';
    fillMidi();
    await loadDevices();
    const sel = $('ipDevice');
    sel.innerHTML = '';
    sel.add(new Option("Computer's default input", ''));
    realDevices().forEach((d, k) => sel.add(new Option(d.label ? shortName(d.label) : 'Input ' + (k + 1), d.deviceId)));
    sel.value = [...sel.options].some((o) => o.value === S.opts.micDevice) ? S.opts.micDevice : '';
    for (const b of $('ipChan').children) b.classList.toggle('on', b.dataset.v === (S.opts.micChannel || 'both'));
    sliders();
    const named = devices.some((d) => d.label);
    $('ipHint').textContent = !P.Input.mic.on && !named
      ? 'Turn listening on (and allow the microphone) to see your devices by name.'
      : gtr
        ? 'Guitar plugged into an audio interface or a USB guitar cable? Pick it above, then the input it\'s plugged into. Strum hard: the bar should move well, but not hit the end. If it barely moves, turn up the gain knob on the interface.'
        : 'Pick the microphone that hears your piano. A digital piano plugged in with USB (MIDI) is found by itself and doesn\'t need this.';
  }

  // Sensitivity and tuning leeway (the same settings as in the Settings panel)
  function sliders() {
    const S = st();
    $('ipSens').value = S.opts.sens;
    $('ipSensOut').textContent = S.opts.sens;
    $('ipLeeway').value = S.opts.leeway || 40;
    $('ipLeewayOut').textContent = '±' + (S.opts.leeway || 40) + '¢';
  }

  function tick() {
    raf = requestAnimationFrame(tick);
    const lv = P.Input.channelLevels();
    lv.slice(0, 2).forEach((pk, k) => {
      const el = $('ipMeter' + (k + 1));
      el.style.width = Math.min(100, (pk / 0.9) * 100) + '%';
      el.style.backgroundColor = pk > 0.97 ? 'var(--bad)' : pk > 0.8 ? '#ffc24d' : '';
    });
  }

  async function restart() {
    const S = st();
    P.app.saveOpts();
    try {
      if (P.Input.mic.on) P.app.stopMic();
      await P.app.startMic();
    } catch (err) {
      P.app.showToast("Couldn't listen to that input: " + P.app.esc(err.message), 6000);
    }
    await fill();
    if (P.GuitarPanel && S.instrument === 'guitar') P.GuitarPanel.refresh();
  }

  async function show() {
    open = true;
    $('inputPop').hidden = false;
    $('inputBtn').classList.add('open');
    $('inputBtn').setAttribute('aria-expanded', 'true');
    await fill();
    // the device names and the meters need listening on (but not when a MIDI keyboard on the piano is how
    // you're heard: the mic was turned off for it)
    if (!P.Input.mic.on && !(midiNames().length && st().instrument === 'piano')) {
      try { await P.app.startMic(); await fill(); } catch (err) { $('ipHint').textContent = "Listening couldn't start: " + err.message + '. Check that Karambit is allowed to use the microphone.'; }
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function hide() {
    if (!open) return;
    open = false;
    $('inputPop').hidden = true;
    $('inputBtn').classList.remove('open');
    $('inputBtn').setAttribute('aria-expanded', 'false');
    cancelAnimationFrame(raf);
  }

  function wire() {
    if (wired) return;
    wired = true;
    $('inputBtn').onclick = (e) => { e.stopPropagation(); $('inputBtn').blur(); open ? hide() : show(); };
    $('ipDevice').onchange = () => { st().opts.micDevice = $('ipDevice').value; $('ipDevice').blur(); restart(); };
    $('ipDevice').addEventListener('keydown', (e) => e.stopPropagation());
    $('ipChan').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      st().opts.micChannel = b.dataset.v;
      b.blur();
      restart();
    };
    const slide = (id, key, other) => {
      $(id).addEventListener('keydown', (e) => e.stopPropagation());
      $(id).oninput = () => { st().opts[key] = +$(id).value; $(other).value = $(id).value; P.app.saveOpts(); sliders(); };
    };
    slide('ipSens', 'sens', 'optSens');
    slide('ipLeeway', 'leeway', 'optLeeway');
    $('ipMidiSound').onclick = () => { P.app.setMidiSound(!st().opts.midiSound); $('ipMidiSound').blur(); fillMidi(); };
    $('ipGtrSetup').onclick = () => { hide(); if (P.GuitarPanel) P.GuitarPanel.show(); };
    document.addEventListener('pointerdown', (e) => { if (open && !e.target.closest('#inputBox')) hide(); });
    window.addEventListener('keydown', (e) => { if (open && e.code === 'Escape') { hide(); e.stopImmediatePropagation(); } }, true);
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      // an interface plugged in or out while Karambit is open
      navigator.mediaDevices.addEventListener('devicechange', () => { loadDevices().then(() => { if (open) fill(); label(); }); });
    }
  }

  P.InputMenu = { wire, label, show, hide, shortName, refresh: fillMidi, get open() { return open; } };
  wire(); // (this script loads at the end of the page, after the toolbar)
})();
