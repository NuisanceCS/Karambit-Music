// The update notice in Settings: the version you have, and a link when a newer one is on GitHub.
// (The desktop app only. It asks GitHub at most every 6 hours, when Settings is opened.)
(function () {
  const $ = (id) => document.getElementById(id);
  const REPO = 'NuisanceCS/Karambit-Music';
  const STORE = 'keyfall.update';
  const EVERY = 6 * 3600 * 1000;
  const desk = window.karambitDesktop;
  const mine = desk && desk.version;

  // 1.2.0 vs 1.10.0: compared number by number
  function newer(a, b) {
    const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function show(latest, state) {
    const row = $('updateRow');
    row.hidden = false;
    if (latest && newer(latest.tag, mine)) {
      row.className = 'update-row new';
      row.innerHTML = `<span><b>Karambit ${esc(latest.tag.replace(/^v/, ''))} is out.</b> You have ${esc(mine)}. Your songs and settings stay when you install it.</span>` +
        `<a class="update-get" href="${esc(latest.url)}" target="_blank" rel="noopener">Download</a>`;
    } else {
      row.className = 'update-row';
      row.innerHTML = `<span>Karambit ${esc(mine)}${state === 'checking' ? ' · checking for updates…' : state === 'failed' ? " · couldn't check for updates" : ' · up to date'}</span>` +
        (state === 'failed' ? '<button class="update-retry">Try again</button>' : '');
      const b = row.querySelector('.update-retry');
      if (b) b.onclick = () => check(true);
    }
  }

  let busy = false;
  async function check(force) {
    if (!mine || busy) return;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) {}
    if (saved && !force && Date.now() - saved.at < EVERY) { show(saved, 'ok'); return; }
    busy = true;
    show(saved, 'checking');
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      saved = { at: Date.now(), tag: j.tag_name, url: j.html_url || `https://github.com/${REPO}/releases/latest` };
      localStorage.setItem(STORE, JSON.stringify(saved));
      show(saved, 'ok');
    } catch (e) {
      show(saved, 'failed');
    } finally {
      busy = false;
    }
  }

  if (!mine) return; // (the browser version has no version to compare)
  // checked each time Settings opens
  new MutationObserver(() => { if (!$('settings').hidden) check(false); }).observe($('settings'), { attributes: true, attributeFilter: ['hidden'] });
  window.PIANO = window.PIANO || {};
  window.PIANO.Update = { check, newer };
})();
