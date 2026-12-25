'use strict';
/* ---------- Spotlight ---------- */

const HERO_MS = 8000;
let heroItems = [], heroAt = 0, heroTimer = 0, heroPaused = calm.matches, heroHeld = false;

const heroArt = m => (innerWidth < 681
  ? (m.coverImage.medium || m.coverImage.large)
  : (m.bannerImage || m.coverImage.extraLarge || m.coverImage.large));
/* Five is all the spotlight shows; asking for ten made the first request twice as big. */
async function loadHero() {
  const box = $('hero');
  // A single-record request paints the first spotlight quickly. The remaining
  // carousel entries are fetched separately after the first item is on screen.
  try {
    await instant(`query{Page(perPage:1){media(type:ANIME,isAdult:false,sort:TRENDING_DESC,status_in:[RELEASING,FINISHED]){${CARD} bannerImage description(asHtml:false)}}}`, {}, ({ Page }) => {
      const first = Page.media.find(m => safeUrl(heroArt(m)));
      if (!first) return;
      heroItems = [first];
      known.set(first.id, first);
      renderHeroItems();
    });
    if (heroItems.length) loadHeroExtras();
  } catch {
    // Keep the useful, static discovery panel in place when AniList is unavailable.
    box.classList.add('fallback');
  }
}

async function loadHeroExtras() {
  try {
    await instant(`query{Page(perPage:5){media(type:ANIME,isAdult:false,sort:TRENDING_DESC,status_in:[RELEASING,FINISHED]){${CARD} bannerImage description(asHtml:false)}}}`, {}, ({ Page }) => {
      const items = Page.media.filter(m => safeUrl(heroArt(m))).slice(0, 5);
      if (items.length <= heroItems.length) return;
      const activeId = heroItems[heroAt]?.id;
      heroItems = items;
      heroItems.forEach(m => known.set(m.id, m));
      heroAt = Math.max(0, heroItems.findIndex(m => m.id === activeId));
      renderHeroItems();
    });
  } catch { /* the first spotlight remains usable without the extra carousel items */ }
}

function renderHeroItems() {
  const box = $('hero');
  const picks = heroItems.map((m, i) => `<button data-hero="${i}" aria-label="Show ${esc(nameOf(m))}">${innerWidth < 681
    ? `<span class="hero-dot" style="--dot:${color(m.coverImage.color)}"></span>`
    : `<img src="${safeUrl(m.coverImage.medium)}" width="96" height="144" alt="" loading="lazy" decoding="async">`}<i></i></button>`).join('');
  box.classList.remove('fallback');
  box.innerHTML = `<div class="hero-art">${heroItems.map(() => '<img width="1600" height="900" alt="" decoding="async">').join('')}</div>
    <div class="hero-text" id="hero-text"></div>
    <div class="hero-pick">${picks}<button class="hero-pause" data-hero-pause></button></div>`;
  showHero(heroAt);
}
/* Only the picture on screen is fetched; the next one follows a few seconds later. */
function heroImage(i) {
  const n = i % heroItems.length, el = $('hero').querySelectorAll('.hero-art img')[n];
  if (el && !el.getAttribute('src')) {
    el.fetchPriority = n === heroAt ? 'high' : 'low';
    el.loading = n === heroAt ? 'eager' : 'lazy';
    el.src = heroArt(heroItems[n]);
  }
}
function showHero(i) {
  heroAt = (i + heroItems.length) % heroItems.length;
  const m = heroItems[heroAt], box = $('hero');
  heroImage(heroAt);
  clearTimeout(showHero.next);
  showHero.next = setTimeout(() => {
    if (!heroPaused && !document.hidden && view === 'home') heroImage(heroAt + 1);
  }, 4000);
  box.querySelectorAll('.hero-art img').forEach((el, n) => el.classList.toggle('on', n === heroAt));
  box.querySelectorAll('[data-hero]').forEach((el, n) => el.setAttribute('aria-pressed', n === heroAt));
  $('hero-text').innerHTML = `<h2>${esc(nameOf(m))}</h2><p class="hero-meta">${esc(metaLine(m))}</p><p class="hero-desc">${esc(plainText(m.description))}</p>
    <div class="d-links"><a class="btn go" href="#/watch/${m.id}">▶ ${sources(m).length ? 'Watch now' : 'Where to watch'}</a><a class="btn glass" href="#/anime/${m.id}">Details</a></div>`;
  heroClock();
}
function heroClock() {
  clearTimeout(heroTimer);
  // A saved "reduced motion" preference stops the slideshow without touching the timer.
  const stop = heroPaused || heroHeld || calm.matches;
  $('hero').classList.toggle('still', stop);
  const b = $('hero').querySelector('[data-hero-pause]');
  if (b) { b.textContent = heroPaused ? '▶' : '❚❚'; b.setAttribute('aria-label', heroPaused ? 'Play slideshow' : 'Pause slideshow'); }
  if (!stop && !document.hidden && view === 'home' && !dialogOpen() && heroItems.length) {
    heroTimer = setTimeout(() => showHero(heroAt + 1), HERO_MS);
  }
}
document.addEventListener('visibilitychange', heroClock);
for (const [on, held] of [['mouseenter', true], ['mouseleave', false], ['focusin', true], ['focusout', false]]) {
  $('hero').addEventListener(on, () => { if (heroHeld !== held) { heroHeld = held; heroClock(); } });
}

/* ---------- Airing ---------- */

/* Airing rows never show streaming links, so the response leaves them out: about a third
   fewer bytes per page of the schedule, which is what the strip waits for. */
const AIR_CARD = 'id title{romaji english native} coverImage{medium large extraLarge color} averageScore episodes duration format status seasonYear';
const AIR = `query($page:Int,$perPage:Int,$a:Int,$b:Int){Page(page:$page,perPage:$perPage){pageInfo{hasNextPage}
  airingSchedules(airingAt_greater:$a,airingAt_lesser:$b,sort:TIME){episode airingAt media{${AIR_CARD} isAdult}}}}`;
const clock = at => at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* AniList returns at most 50 airings per page, and a busy day has more than that, so
   the whole window is walked until AniList says there is nothing left. `truncated` is
   shown to the visitor instead of quietly losing episodes. */
const AIR_MAX_PAGES = 6;
// The home strip is a preview of the next 24 hours, so it stops after two pages (100
// episodes) instead of walking the whole window before drawing anything.
const HOME_AIR_PAGES = 2;
async function airingsBetween(from, to, maxPages = AIR_MAX_PAGES) {
  return collectAirings(async (page, perPage) => {
    const { Page } = await gql(AIR, { page, perPage, a: from, b: to });
    const items = (Page.airingSchedules || []).filter(s => s.media && !s.media.isAdult);
    items.forEach(s => known.set(s.media.id, s.media));
    return { items, hasNextPage: Page.pageInfo?.hasNextPage };
  }, { maxPages });
}
async function loadAiring() {
  const box = $('air-list');
  // Rounded so repeat visits within five minutes reuse the cached response.
  const from = Math.floor(Date.now() / 300e3) * 300;
  box.innerHTML = '<li class="air-msg">Loading the schedule…</li>';
  try {
    const { items: all, truncated } = await airingsBetween(from, from + 86400, HOME_AIR_PAGES);
    const items = all.filter(s => s.airingAt * 1000 > Date.now());
    box.innerHTML = items.map((s, i) => {
      const m = s.media, at = new Date(s.airingAt * 1000);
      return `<li style="--i:${Math.min(i, 8)}"><time datetime="${at.toISOString()}">${clock(at)}</time><span class="in" data-at="${+at}">${wait(at)}</span>
        <a href="#/anime/${m.id}"><img src="${safeUrl(m.coverImage.medium)}" width="56" height="80" alt="" loading="lazy" decoding="async"><span><b>${esc(nameOf(m))}</b><small>Episode ${s.episode}</small></span></a></li>`;
    }).join('') || '<li class="air-msg">Nothing is scheduled in the next 24 hours.</li>';
    if (truncated) box.insertAdjacentHTML('beforeend', '<li class="air-msg">Showing the next 100 episodes. The schedule page lists each day in full.</li>');
  } catch (err) {
    box.innerHTML = `<li class="air-msg"><p>${esc(err.message)}</p><button class="btn" data-retry="air">Try again</button></li>`;
  }
}
// The countdown does not need a one-second repaint. Update only while schedule views are visible.
setInterval(() => {
  if (document.hidden || !['home', 'week', 'latest'].includes(view)) return;
  document.querySelectorAll('[data-at]').forEach(el => {
    const t = wait(+el.dataset.at);
    if (el.textContent !== t) el.textContent = t;
  });
}, 15000);

/* ---------- Weekly schedule ---------- */

let day = 0, dayRun = 0;
async function renderWeek() {
  const run = ++dayRun, box = $('day-list');
  const start = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
  keepFocus($('days'), () => {
    $('days').innerHTML = Array.from({ length: 7 }, (_, n) => `<button data-day="${n}" aria-pressed="${n === day}">${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : start(n).toLocaleDateString([], { weekday: 'long' })}</button>`).join('');
  });
  pill($('days'));
  box.innerHTML = '<div class="msg"><p>Loading the schedule…</p></div>';
  try {
    const { items, truncated } = await airingsBetween(start(day) / 1000 - 1, start(day + 1) / 1000);
    if (run !== dayRun) return;
    box.innerHTML = items.map(s => {
      const m = s.media, at = new Date(s.airingAt * 1000);
      return `<article class="slot"><time datetime="${at.toISOString()}">${clock(at)}</time><a href="#/anime/${m.id}"><img src="${safeUrl(m.coverImage.medium)}" width="56" height="80" alt="" loading="lazy" decoding="async"></a>
        <div><a class="name" href="#/anime/${m.id}">${esc(nameOf(m))}</a><p class="meta">Episode ${s.episode}${m.episodes ? ` of ${m.episodes}` : ''}, <span data-at="${+at}">${wait(at)}</span></p></div>
        <button class="add" data-add="${m.id}"></button></article>`;
    }).join('') || emptyState({ glyph: '▤', title: 'No episodes scheduled', text: 'Nothing is listed for this day yet. Tomorrow may be busier, or the schedule may not be updated.' });
    if (truncated) box.insertAdjacentHTML('beforeend', '<div class="msg"><p>This day has more episodes than AniList returns at once, so the list stops early. Choose another day or reload later.</p></div>');
    reveal(box);
    refreshMarks();
  } catch (err) {
    if (run === dayRun) box.innerHTML = `<div class="msg"><p>${esc(err.message)}</p><button class="btn" data-retry="week">Try again</button></div>`;
  }
}

/* ---------- Surprise, share, theme ---------- */

async function surprise() {
  const b = $('surprise');
  b.disabled = true;
  try {
    const { Page } = await gql(`query($p:Int){Page(page:$p,perPage:1){media(type:ANIME,isAdult:false,sort:POPULARITY_DESC,averageScore_greater:72){${CARD}}}}`, { p: 1 + Math.floor(Math.random() * 600) });
    const m = Page.media[0];
    if (!m) throw new Error('Nothing came up. Try again.');
    known.set(m.id, m);
    location.hash = `#/anime/${m.id}`;
  } catch (err) { toast(err.message); }
  b.disabled = false;
}
async function share(id) {
  const url = `${location.href.split('#')[0]}#/anime/${id}`, title = nameOf(known.get(id));
  try {
    if (navigator.share) await navigator.share({ title, url });
    else { await navigator.clipboard.writeText(url); toast('Link copied'); }
  } catch (err) { if (err.name !== 'AbortError') toast('This browser blocked sharing. Copy the address from the address bar.'); }
}
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#07091a' : '#ffffff';
  $('theme').textContent = t === 'dark' ? 'Light' : 'Dark';
  $('theme').setAttribute('aria-label', `Switch to ${t === 'dark' ? 'light' : 'dark'} theme`);
  try { localStorage.setItem('tsugi-theme', t); } catch { /* theme just resets on reload */ }
}
const flipTheme = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
