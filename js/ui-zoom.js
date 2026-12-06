// The size of the whole interface. "Auto" (the default) keeps the top bar on one line: on a smaller screen
// everything is made a little smaller until it fits, and back up to normal size when there's room again.
// Or a fixed size, chosen in Settings or with Ctrl + / Ctrl − / Ctrl 0.
(function () {
  const P = window.PIANO;
  const $ = (id) => document.getElementById(id);
  const KEY = 'karambit.uiZoom';
  const STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
  const MIN_AUTO = 0.67;
  const desk = window.karambitDesktop;
  let setting = localStorage.getItem(KEY) || 'auto';
  let zoom = 1;

  // (the desktop app zooms like a browser does; in a browser, CSS zoom does the same)
  function apply(f) {
    f = Math.round(f * 100) / 100;
    if (f === zoom) return;
    zoom = f;
    if (desk && desk.setZoom) desk.setZoom(f);
    else document.documentElement.style.zoom = f === 1 ? '' : String(f);
    const now = $('zoomNow');
    if (now) now.textContent = setting === 'auto' ? `now ${Math.round(f * 100)}%` : '';
    window.dispatchEvent(new Event('resize'));
  }

  // A row of the top bar that has run onto a second line
  const rows = () => [...document.querySelectorAll('.toolbar .tb-row')];
  function wrapped() {
    return rows().some((r) => {
      const kids = [...r.children].filter((c) => c.offsetParent && c.offsetWidth);
      if (kids.length < 2) return false;
      const tops = kids.map((c) => c.offsetTop + c.offsetHeight / 2);
      return Math.max(...tops) - Math.min(...tops) > 12;
    });
  }
  let busy = false;
  let blocked = '';
  const situation = () => Math.round(innerWidth * zoom) + '|' + rows().map((r) => [...r.children].filter((c) => c.offsetParent).length).join(',');
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  async function fit() {
    if (setting !== 'auto' || busy) return;
    busy = true;
    try {
      // smaller while the bar runs onto two lines
      for (let i = 0; i < 12 && wrapped() && zoom > MIN_AUTO + 0.001; i++) { apply(Math.max(MIN_AUTO, zoom - 0.05)); await frame(); }
      // and back up, a step at a time, while there's room
      // (not again at a size that didn't fit, until the window or the bar changes)
      const here = situation();
      for (let i = 0; i < 12 && zoom < 1 && here !== blocked && !wrapped(); i++) {
        apply(Math.min(1, zoom + 0.05));
        await frame();
        if (wrapped()) { apply(zoom - 0.05); await frame(); blocked = situation(); break; }
      }
    } finally { busy = false; }
  }
  let t = 0;
  const fitSoon = () => { clearTimeout(t); t = setTimeout(fit, 120); };

  function choose(v) {
    setting = v;
    localStorage.setItem(KEY, v);
    if ($('optZoom')) $('optZoom').value = v;
    if (v === 'auto') { apply(1); fitSoon(); }
    else apply(+v);
    if (v === 'auto') setTimeout(() => { if ($('zoomNow')) $('zoomNow').textContent = `now ${Math.round(zoom * 100)}%`; }, 600);
  }
  function step(d) {
    const cur = STEPS.reduce((b, s) => (Math.abs(s - zoom) < Math.abs(b - zoom) ? s : b), 1);
    const i = Math.max(0, Math.min(STEPS.length - 1, STEPS.indexOf(cur) + d));
    choose(String(STEPS[i]));
    P.app && P.app.showToast && P.app.showToast(`Interface size <b>${Math.round(STEPS[i] * 100)}%</b>. Settings has <b>Auto</b> to fit the screen again.`, 2500);
  }

  function wire() {
    const sel = $('optZoom');
    if (sel) { sel.value = setting; sel.onchange = () => { choose(sel.value); sel.blur(); }; }
    const bar = document.querySelector('.toolbar');
    if (bar) new ResizeObserver(fitSoon).observe(bar);
    window.addEventListener('resize', fitSoon);
    // (when the bar's buttons change: a song opens, the library shows)
    if (bar) new MutationObserver(fitSoon).observe(bar, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'], childList: true });
    window.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); e.stopImmediatePropagation(); step(1); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); e.stopImmediatePropagation(); step(-1); }
      else if (e.key === '0') { e.preventDefault(); e.stopImmediatePropagation(); choose('auto'); }
    }, true);
    if (setting === 'auto') { if (desk && desk.getZoom) zoom = desk.getZoom(); fitSoon(); }
    else apply(+setting);
  }

  P.UiZoom = { choose, get zoom() { return zoom; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
