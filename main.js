'use strict';
/* ---------- Routing ---------- */

let homeLoaded = false;
function showView(hash) {
  lastView = hash;
  if (rendered === hash) return;
  const had = view;
  rendered = hash;
  const watching = hash.match(/^#\/watch\/(\d{1,9})(?:\/(\d{1,6}))?$/);
  const name = hash.slice(2).split('?')[0];
  // Older shared links put the filters straight after "#/".
  view = watching ? 'watch' : hash.startsWith('#/?') ? 'browse' : name === '' ? 'home' : ['browse', 'list', 'week', 'latest', 'genres', 'history'].includes(name) ? name : 'text';
  if (had === 'watch' && view !== 'watch') leaveWatch();
  document.title = 'Tsugi · Watch and track anime';
  for (const [k, id] of [['home', 'home'], ['browse', 'browse'], ['list', 'mylist'], ['week', 'week'], ['latest', 'latest'], ['genres', 'genres'], ['history', 'history'], ['text', 'text'], ['watch', 'watch']]) $(id).hidden = view !== k;
  if (view !== 'browse' || had !== 'browse') window.scrollTo(0, 0);
  const p = new URLSearchParams(hash.split('?')[1] || '');
  const nav = view === 'browse' && ['free', 'popular'].includes(p.get('tab')) && !p.get('q') ? p.get('tab') : view;
  document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (view !== 'browse' && document.activeElement !== $('q')) $('q').value = '';
  if (view === 'list') { renderList(); reveal($('rows')); return; }
  if (view === 'week') return void renderWeek();
  if (watching) return void openWatch(+watching[1], +watching[2] || 0);
  if (view === 'home') {
    renderContinue();
    if (!homeLoaded) { homeLoaded = true; loadHero(); loadAiring(); loadRows(); }
    return;
  }
  if (view === 'latest') return void loadLatest();
  if (view === 'history') return renderHistory();
  if (view === 'genres') return void loadGenres();
  if (view === 'text') return showText(name);
  filters = {
    tab: Object.hasOwn(TABS, p.get('tab') || '') ? p.get('tab') : 'trending',
    q: (p.get('q') || '').trim(),
    genre: GENRES.includes(p.get('genre')) ? p.get('genre') : '',
    format: Object.hasOwn(FORMATS, p.get('format') || '') ? p.get('format') : '',
    year: /^(19|20)\d\d$/.test(p.get('year') || '') ? p.get('year') : '',
  };
  renderBrowse();
}
function route() {
  const hash = location.hash || '#/';
  const m = hash.match(/^#\/anime\/(\d{1,9})$/);
  if (m) {
    if (rendered === null) showView('#/');
    if (ytPlayer?.pauseVideo && now?.live) ytPlayer.pauseVideo();
    if (aniPlayer && now?.mode === 'anipm') aniPlayer.pause().catch(() => {});
    openDetail(+m[1]);
  } else {
    detailRun++;
    if (detail.open) detail.close();
    detail.innerHTML = ''; // also stops a trailer
    document.body.append($('toast'));
    showView(hash);
  }
}

/* ---------- Events ---------- */

const RETRY = { air: loadAiring, rows: loadRows, latest: () => loadLatest(), latestMore: () => loadLatest(true), grid: () => loadGrid(), more: () => loadGrid(true), detail: route, week: renderWeek, watch: () => { const match = rendered.match(/^#\/watch\/(\d+)(?:\/(\d+))?/); if (match) openWatch(+match[1], +match[2] || 0); } };

document.addEventListener('click', ev => {
  if (ev.target === detail) return closeDetail(); // backdrop
  const b = ev.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.add) {
    const id = +d.add;
    if (list.has(id)) location.hash = `#/anime/${id}`;
    else { addToList(id); toast(`Added ${list.get(id).title} to Plan to watch`); }
  }
  else if (d.tab) { $('q').value = ''; setFilters({ tab: d.tab, q: '' }); }
  else if (d.listtab) { listTab = d.listtab; renderList(); }
  else if (d.step) update(+d.id, { progress: list.get(+d.id).progress + +d.step });
  else if (d.del) remove(+d.del);
  else if (d.detailAdd) {
    const box = b.closest('.track');
    addToList(+d.id, d.detailAdd);
    box.querySelector('select')?.focus();
  }
  else if (d.hero) showHero(+d.hero);
  else if ('heroPause' in d) { heroPaused = !heroPaused; heroHeld = false; heroClock(); }
  else if (d.day) { day = +d.day; renderWeek(); }
  else if (d.trailer) {
    const box = detail.querySelector('.banner');
    box.classList.add('film');
    box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${d.trailer}?autoplay=1&rel=0" title="Trailer" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`;
    detail.scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
    b.remove();
  }
  else if (d.share) share(+d.share);
  else if (d.ep !== undefined) playAt(+d.ep);
  else if (d.move) playAt((now?.index ?? 0) + +d.move);
  else if (d.source) { $('source').value = d.source; startPlayer(now.srcs.find(s => s.key === d.source)); }
  else if ('youtubeFallback' in d) { if (now?.srcs?.length) startPlayer(now.srcs[0], now.mode === 'anipm' ? (now.currentEpisode || 1) : (now.index + 1)); else toast('No official YouTube player is listed for this title.'); }
  else if ('anipmReturn' in d) returnToAniPM();
  else if ('lights' in d) lights();
  else if ('wide' in d) wide();
  else if ('erase' in d) {
    // A second press confirms, because some previews block pop-up questions.
    if (!b.dataset.sure) {
      const label = b.textContent;
      b.dataset.sure = '1';
      b.textContent = 'Press again to erase everything';
      setTimeout(() => { delete b.dataset.sure; b.textContent = label; }, 5000);
      return;
    }
    [STORE, HISTORY, 'tsugi-theme', 'tsugi-autonext', 'tsugi-cache'].forEach(k => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } });
    list = new Map(); past = {};
    refreshMarks();
    toast('Everything saved here was erased');
  }
  else if (d.forget) { past[d.forget].hide = true; savePast(); renderContinue(); }
  else if (d.drop) dropHistory(d.drop);
  else if ('tiles' in d) b.setAttribute('aria-pressed', $('queue').classList.toggle('tiles'));
  else if ('undo' in d) { undo?.(); $('toast').textContent = ''; }
  else if ('close' in d) closeDetail();
  else if ('clear' in d) { $('q').value = ''; location.hash = '#/browse'; }
  else if (d.retry) RETRY[d.retry]();
});
document.addEventListener('change', ev => {
  const d = ev.target.dataset;
  if (d.status) update(+d.status, { status: ev.target.value });
  if (d.score) update(+d.score, { score: +ev.target.value });
  if (ev.target.id === 'speed') { aniPlayer?.setPlaybackRate?.(+ev.target.value).catch(() => {}); ytPlayer?.setPlaybackRate?.(+ev.target.value); }
  if (ev.target.id === 'autonext') setAutoNext(ev.target.checked);
  if (ev.target.id === 'source') startPlayer(now.srcs.find(s => s.key === ev.target.value));
});
detail.addEventListener('cancel', ev => { ev.preventDefault(); closeDetail(); });

document.addEventListener('keydown', ev => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || detail.open || ev.target.closest?.('input, select, textarea')) return;
  const k = ev.key.toLowerCase();
  if (k === '/') { ev.preventDefault(); $('q').focus(); }
  else if (k === 's' && !$('surprise').disabled) surprise();
  else if (k === 't') flipTheme();
  else if (view === 'watch' && now) {
    if (k === 'n') playAt(now.index + 1);
    if (k === 'p') playAt(now.index - 1);
    if (k === 'l') lights();
  }
  if (k === 'escape' && document.body.classList.contains('lights')) lights();
});

document.addEventListener('input', ev => { if (ev.target.id === 'ep-find') findEpisode(); });
$('clear-history').addEventListener('click', clearHistory);
$('latest-more').addEventListener('click', () => loadLatest(true));

for (const k of ['genre', 'format', 'year']) $(k).addEventListener('change', e => setFilters({ [k]: e.target.value }));
$('more').addEventListener('click', () => loadGrid(true));
$('surprise').addEventListener('click', surprise);
$('theme').addEventListener('click', flipTheme);
$('pick').addEventListener('click', () => {
  const pool = [...list.values()].filter(e => e.status === 'planned');
  if (pool.length) location.hash = `#/anime/${pool[Math.floor(Math.random() * pool.length)].id}`;
  else toast('Add something to Plan to watch first.');
});
$('export').addEventListener('click', exportList);
$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', e => { if (e.target.files[0]) importList(e.target.files[0]); e.target.value = ''; });
window.addEventListener('storage', e => {
  if (e.key === STORE) { list = readList(); refreshMarks(); }
  if (e.key === HISTORY) { past = readPast(); renderContinue(); if (view === 'history') renderHistory(); }
});
window.addEventListener('pagehide', remember);
window.addEventListener('hashchange', () => morph(route));

$('genre').insertAdjacentHTML('beforeend', GENRES.map(g => `<option>${g}</option>`).join(''));
$('format').insertAdjacentHTML('beforeend', options(FORMATS));
$('year').insertAdjacentHTML('beforeend', Array.from({ length: nextSeason.year - 1979 }, (_, i) => `<option>${nextSeason.year - i}</option>`).join(''));
// Last resort: say so instead of leaving a control that silently does nothing.
window.addEventListener('error', e => { if (e.error) toast('Something went wrong. Reload the page if it looks stuck.'); });
window.addEventListener('unhandledrejection', () => toast('Something went wrong. Reload the page if it looks stuck.'));

setTheme(document.documentElement.dataset.theme);
refreshMarks();
route();

// Tab widths change once the real font arrives, so the markers are measured again.
document.fonts?.ready.then(() => ['tabs', 'days', 'list-tabs'].forEach(id => { $(id).querySelector('.pill')?.remove(); pillAt.delete(id); pill($(id)); }));

// Reaching this line means every script loaded and the page is drawn.
$('boot').remove();

/* Removes the offline helper that an earlier version installed; it could get in the way of loading the site. */
(async () => {
  try {
    for (const r of await navigator.serviceWorker.getRegistrations()) {
      if ((r.active || r.waiting || r.installing)?.scriptURL === new URL('sw.js', location.href).href) await r.unregister();
    }
    await caches.delete('tsugi-files');
  } catch { /* not available here, so nothing was installed */ }
})();
