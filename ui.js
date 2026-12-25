'use strict';
/* ---------- Interface layer: touch feedback, saved preferences, recent titles

   One file for the small pieces of behaviour the visual layer needs. It loads after
   app.js and fx.js (so `store`, `motion`, `calm`, `toast` and `reveal` already exist)
   and before the page renderers, which call `emptyState()` and `renderRecent()`.

   Everything here is delegated: one pointer listener for the whole document, one
   rAF-throttled scroll listener, one hashchange listener. Nothing is attached to
   individual cards, so re-rendering a grid costs nothing. See README: "Interface layer".

   Globals from earlier scripts: $ esc esc nameOf safeUrl store KEYS motion calm toast
   reveal pill, and TsugiCore. */

const PRESSABLE = '.card, .btn, .tool, .icon, .add, .quick, .tabs button, .seg button, .top nav a, .chips a, .genre, .ep, .slot, .row, .past, .resume, #back-top, .rail-head a, .hints-all, #hints a, .hero-pick button, .close';

/* ---------- Saved preferences ---------- */

let uiDensity = TsugiCore.parseDensity(store.get(KEYS.density));
let dataSaver = store.get('tsugi-datasaver') === '1';

function applyDataSaver() {
  document.documentElement.classList.toggle('data-saver', dataSaver);
  document.querySelectorAll('[data-datasaver]').forEach(b => b.setAttribute('aria-pressed', String(dataSaver)));
  const note = $('datasaver-note');
  if (note) note.textContent = dataSaver
    ? 'On: fewer decorative effects and lighter image loading behaviour.'
    : 'Off: automatic low-power mode still protects slower devices.';
}
function setDataSaver(next) {
  dataSaver = !!next;
  store.set('tsugi-datasaver', dataSaver ? '1' : '0');
  applyDataSaver();
  toast(dataSaver ? 'Data saver enabled' : 'Data saver disabled');
}

function applyPrefs() {
  const root = document.documentElement;
  root.dataset.density = uiDensity;
  root.dataset.motion = motion.mode;
  document.querySelectorAll('[data-density-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.densitySet === uiDensity)));
  document.querySelectorAll('[data-motion-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.motionSet === motion.mode)));
  syncDensityNote();
  applyDataSaver();
}
function syncDensityNote() {
  const note = $('density-note');
  if (note) note.textContent = uiDensity === 'compact' ? 'Compact: more posters per row, smaller captions.' : 'Comfortable: larger posters, easier tapping.';
  const mnote = $('motion-note');
  if (mnote) {
    const os = motion.system;
    mnote.textContent = os
      ? 'Your system asks for reduced motion, so Tsugi is calm whatever is chosen here.'
      : motion.mode === 'full' ? 'Full motion: entrances, glass highlights and the spotlight slideshow.'
        : motion.mode === 'calm' ? 'Reduced motion: no slideshow, ripple or parallax; colours and states still animate.'
          : 'Minimal motion: no transitions at all.';
  }
}
function setDensity(next) {
  uiDensity = TsugiCore.parseDensity(next);
  store.set(KEYS.density, uiDensity);
  applyPrefs();
  toast(uiDensity === 'compact' ? 'Compact cards' : 'Comfortable cards');
}
/* "Erase everything" also forgets the two preferences, so the page is back to defaults. */
function resetPrefs() {
  motion.set('full');
  uiDensity = 'comfortable';
  dataSaver = false;
  applyPrefs();
}
function setMotionLevel(next) {
  motion.set(next);
  store.set(KEYS.motion, motion.mode);
  applyPrefs();
  // The spotlight reads `calm` itself; it only needs to be told to re-check.
  if (typeof heroClock === 'function') heroClock();
  toast(motion.mode === 'full' ? 'Full motion' : motion.mode === 'calm' ? 'Reduced motion' : 'Minimal motion');
}

/* ---------- Recently viewed ---------- */

const recent = () => TsugiCore.parseRecent(store.get(KEYS.recent));

/* Called from openDetail() once the title's real data is in. */
function noteViewed(m) {
  if (!m || !m.id) return;
  const next = TsugiCore.pushRecent(store.get(KEYS.recent), {
    id: m.id,
    title: nameOf(m),
    cover: safeUrl((m.coverImage && m.coverImage.large) || ''),
    at: Date.now(),
  });
  store.put(KEYS.recent, next);
  if (view === 'home') renderRecent();
}

function renderRecent() {
  const box = $('recent');
  if (!box) return;
  const items = recent();
  box.hidden = !items.length;
  if (!items.length) return;
  const rail = box.querySelector('#recent-row');
  if (!rail) return;
  rail.innerHTML = items.map(e => `<article class="card">
      <a href="#/anime/${e.id}"><div class="cover">${e.cover ? `<img src="${esc(e.cover)}" width="220" height="330" alt="" loading="lazy" decoding="async">` : ''}</div>
      <h3>${esc(e.title)}</h3></a></article>`).join('');
  reveal(rail);
}

function clearRecent() {
  const old = store.get(KEYS.recent);
  store.put(KEYS.recent, []);
  renderRecent();
  toast('Recently viewed cleared', () => { if (old !== null) store.set(KEYS.recent, old); renderRecent(); });
}

/* ---------- Empty states ---------- */

/* One reusable composition: a glyph, a short title, a sentence and real actions. */
function emptyState({ glyph = '次', title, text, actions = [] }) {
  return `<div class="empty"><span class="glyph" aria-hidden="true">${esc(glyph)}</span>
    <h3>${esc(title)}</h3><p>${esc(text)}</p>
    ${actions.length ? `<div class="d-links">${actions.map(a => a.href
      ? `<a class="btn quiet" href="${esc(a.href)}">${esc(a.label)}</a>`
      : `<button class="btn quiet" data-${esc(a.act)}>${esc(a.label)}</button>`).join('')}</div>` : ''}</div>`;
}

/* ---------- Touch and pointer feedback ---------- */

/* One listener adds `.is-pressed` to whatever was pressed; CSS does the rest. The
   element is found once per press, so grids of hundreds of cards cost nothing. */
let pressedEl = null, pressTimer = 0;
function release() {
  clearTimeout(pressTimer);
  if (pressedEl) pressedEl.classList.remove('is-pressed');
  pressedEl = null;
}
document.addEventListener('pointerdown', ev => {
  if (ev.button > 0) return;
  const el = ev.target.closest?.(PRESSABLE);
  if (!el || el.disabled) return;
  release();
  el.classList.add('is-pressed');
  pressedEl = el;
  // A long press or a drag that never reports pointerup must not leave a card sunk.
  pressTimer = setTimeout(release, 1200);
}, { passive: true });
document.addEventListener('pointerup', release, { passive: true });
document.addEventListener('pointercancel', release, { passive: true });
addEventListener('blur', release);

/* Poster artwork that fails to load leaves a tidy placeholder instead of a gap. */
document.addEventListener('error', ev => {
  const img = ev.target;
  if (!img || img.tagName !== 'IMG') return;
  const box = img.closest('.cover, .shot, .banner');
  if (!box) return;
  img.remove();
  box.classList.add('no-art');
}, true);

/* ---------- Back to top and the tucked header ---------- */

const backTop = document.createElement('button');
backTop.id = 'back-top';
backTop.type = 'button';
backTop.dataset.top = '';
backTop.setAttribute('aria-label', 'Back to top');
backTop.innerHTML = '<span aria-hidden="true">↑</span>';
document.body.append(backTop);

let lastScroll = 0, scrollQueued = false;
function onScrollFrame() {
  scrollQueued = false;
  const y = Math.max(0, (typeof scrollY === 'number' ? scrollY : 0) || document.documentElement.scrollTop || 0);
  if (y > 600) backTop.dataset.on = ''; else delete backTop.dataset.on;
  // Phones: the sticky header steps out of the way while reading downwards.
  const header = document.querySelector('.top');
  if (header && !dialogOpen()) {
    const down = y > lastScroll + 6, up = y < lastScroll - 6;
    if (y > 180 && down) header.classList.add('tucked');
    else if (up || y <= 180) header.classList.remove('tucked');
  }
  lastScroll = y;
}
addEventListener('scroll', () => { if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(onScrollFrame); } }, { passive: true });
addEventListener('resize', () => { if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(onScrollFrame); } }, { passive: true });

/* ---------- Page entrance ---------- */

/* Restarts the entrance animation for the section that just became visible. It runs a
   frame after the router has finished, so it never competes with the view transition. */
function uiPageIn() {
  if (calm.matches) return;
  const section = document.querySelector('main > section:not([hidden])');
  if (!section) return;
  section.classList.remove('page-in');
  void section.offsetWidth; // one reflow per navigation, on purpose: it restarts the animation
  section.classList.add('page-in');
}
addEventListener('hashchange', () => requestAnimationFrame(uiPageIn));

/* ---------- Clicks and changes owned by this layer ---------- */

document.addEventListener('click', ev => {
  const b = ev.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if ('top' in d) { scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' }); return; }
  if (d.motionSet) { setMotionLevel(d.motionSet); return; }
  if (d.densitySet) { setDensity(d.densitySet); return; }
  if ('recentClear' in d) { clearRecent(); return; }
});

applyPrefs();
renderRecent();
