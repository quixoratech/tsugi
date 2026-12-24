'use strict';
/* ---------- Home rows ---------- */

const ROWS = [
  ['free', 'Watch for Free on YouTube', '#/browse?tab=free', 'licensedById_in:[13],sort:POPULARITY_DESC', 14],
  ['trending', 'Trending now', '#/browse', 'sort:TRENDING_DESC'],
  ['popular', 'Most popular', '#/browse?tab=popular', 'sort:POPULARITY_DESC'],
  ['season', `New in ${TABS.season.label}`, '#/browse?tab=season', `season:${nowSeason.season},seasonYear:${nowSeason.year},sort:POPULARITY_DESC`],
  ['action', 'Action', '#/browse?genre=Action', 'genre:"Action",sort:TRENDING_DESC'],
  ['romance', 'Romance', '#/browse?genre=Romance', 'genre:"Romance",sort:TRENDING_DESC'],
  ['fantasy', 'Fantasy', '#/browse?genre=Fantasy', 'genre:"Fantasy",sort:TRENDING_DESC'],
];
const rail = html => `<div class="rail">${html}</div>`;
const rowHead = r => `<div class="rail-head"><h2>${r[1]}</h2><a href="${r[2]}" aria-label="See all: ${r[1]}">See all</a></div>`;
let rowsLeft = null;
function loadRows() {
  const box = $('rows-home');
  box.innerHTML = ROWS.map(r => `<section data-row="${r[0]}">${rowHead(r)}${rail('<div class="card skel"><div class="cover"></div></div>'.repeat(6))}</section>`).join('');
  fillRows(ROWS.slice(0, 2));
  // The other rows wait until someone scrolls toward them.
  rowsLeft?.disconnect();
  if ('IntersectionObserver' in window) {
    rowsLeft = new IntersectionObserver(e => {
      if (!e.some(x => x.isIntersecting)) return;
      rowsLeft.disconnect();
      fillRows(ROWS.slice(2));
    }, { rootMargin: '500px' });
    rowsLeft.observe(box.children[2]);
  } else {
    // Without the observer API, load the remaining rails rather than leaving permanent skeletons.
    fillRows(ROWS.slice(2));
  }
}
async function fillRows(rows) {
  const box = $('rows-home'), at = r => box.querySelector(`[data-row="${r[0]}"]`);
  try {
    // One request fills several rows.
    await instant(`query{${rows.map(r => `${r[0]}:Page(perPage:${r[4] || 12}){media(type:ANIME,isAdult:false,${r[3]}){${CARD}}}`).join(' ')}}`, {}, data => {
      for (const r of rows) {
        const items = data[r[0]].media.filter(m => r[0] !== 'free' || sources(m).length), el = at(r);
        if (!el) continue;
        el.hidden = !items.length;
        el.innerHTML = rowHead(r) + rail(items.map(card).join(''));
      }
      refreshMarks();
      dealRows(box);
    });
  } catch (err) {
    if (rows.some(r => at(r)?.querySelector('.card:not(.skel)'))) return; // saved rows are already showing
    rows.slice(1).forEach(r => { if (at(r)) at(r).hidden = true; });
    if (at(rows[0])) at(rows[0]).innerHTML = `${rowHead(rows[0])}<p>${esc(err.message)}</p><p><button class="btn" data-retry="rows">Try again</button></p>`;
  }
}

/* ---------- Latest episodes ---------- */

let latestPage = 0, latestBefore = 0, latestRun = 0;
function ago(at) {
  const m = Math.max(1, Math.round((Date.now() - at) / 60e3));
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
}
async function loadLatest(append) {
  const run = ++latestRun, box = $('latest-list'), more = $('latest-more'), msg = $('latest-msg');
  // The end time is fixed on the first page so later pages do not shift.
  if (!append) { latestPage = 0; latestBefore = Math.floor(Date.now() / 300e3) * 300; box.innerHTML = ''; }
  more.hidden = true;
  msg.innerHTML = '<div class="msg"><p>Loading episodes…</p></div>';
  try {
    const { Page } = await gql(`query($p:Int,$t:Int){Page(page:$p,perPage:40){pageInfo{hasNextPage} airingSchedules(airingAt_lesser:$t,sort:TIME_DESC){episode airingAt media{${CARD} isAdult}}}}`, { p: latestPage + 1, t: latestBefore });
    if (run !== latestRun) return;
    latestPage++;
    msg.innerHTML = '';
    box.insertAdjacentHTML('beforeend', Page.airingSchedules.filter(s => s.media && !s.media.isAdult).map(s => {
      const m = s.media;
      known.set(m.id, m);
      return `<article class="slot"><time datetime="${new Date(s.airingAt * 1000).toISOString()}">${ago(s.airingAt * 1000)}</time><a href="#/anime/${m.id}" tabindex="-1" aria-hidden="true"><img src="${safeUrl(m.coverImage.medium)}" alt="" loading="lazy" decoding="async"></a>
        <div><a class="name" href="#/anime/${m.id}">${esc(nameOf(m))}</a><p class="meta">Episode ${s.episode}${sources(m).length ? ', official channel available' : ''}</p></div><button class="add" data-add="${m.id}"></button></article>`;
    }).join(''));
    if (!box.children.length) msg.innerHTML = '<div class="msg"><p>No episodes have aired recently.</p></div>';
    more.hidden = !Page.pageInfo.hasNextPage;
    reveal(box);
    refreshMarks();
  } catch (err) {
    if (run === latestRun) msg.innerHTML = `<div class="msg"><p>${esc(err.message)}</p><button class="btn" data-retry="${append ? 'latestMore' : 'latest'}">Try again</button></div>`;
  }
}

/* ---------- Genres ---------- */

async function loadGenres() {
  const box = $('genre-list');
  const tile = (g, m) => `<a class="genre" href="#/browse?genre=${encodeURIComponent(g)}">${m && safeUrl(m.bannerImage) ? `<img src="${safeUrl(m.bannerImage)}" alt="" loading="lazy">` : ''}<b>${g}</b></a>`;
  box.innerHTML = GENRES.map(g => tile(g)).join('');
  reveal(box);
  try {
    const data = await gql(`query{${GENRES.map((g, i) => `g${i}:Page(perPage:6){media(type:ANIME,isAdult:false,genre:"${g}",sort:POPULARITY_DESC){id bannerImage}}`).join(' ')}}`, {});
    const used = new Set();
    box.innerHTML = GENRES.map((g, i) => {
      const m = data[`g${i}`].media.find(x => x.bannerImage && !used.has(x.id));
      if (m) used.add(m.id);
      return tile(g, m);
    }).join('');
    reveal(box);
  } catch { /* the links work without artwork */ }
}

/* ---------- Text pages ---------- */

const TEXT = {
  about: `<h2>About Tsugi</h2>
    <p>Tsugi is a place to discover anime, watch available episodes through embedded third-party players, and remember where you stopped. The name (次) means “next”.</p>
    <h3>Where the videos come from</h3>
    <p>Anime information and artwork are provided by AniList. When AniPM has an available episode, Tsugi uses AniPM’s embedded player. Existing official YouTube links remain available as an alternative. Tsugi does not host, copy, download, or re-stream video.</p>
    <h3>Why some episodes do not play</h3>
    <p>Episode availability and playback depend on independent third-party sources, their regional restrictions, and their own terms. A title in the catalogue does not guarantee that every episode or audio version is available.</p>
    <h3>Credits</h3>
    <p>Titles, descriptions, artwork and air times come from <a href="https://anilist.co" target="_blank" rel="noopener">AniList</a>. They belong to their respective owners.</p>`,
  privacy: `<h2>Privacy</h2>
    <p>Tsugi has no accounts, no analytics and no server of its own.</p>
    <h3>Kept in this browser</h3>
    <p>Your list, watch history, theme, autoplay choice and recently loaded listings are saved in this browser’s storage. They are not sent to Tsugi and do not sync between devices. You can export or import your list, and erase everything below.</p>
    <p><button class="btn quiet" data-erase>Erase all my data</button></p>
    <h3>Other services</h3>
    <p>Your browser contacts these services directly, and each one sees your IP address and handles it under its own policy:</p>
    <ul><li>AniList, for anime data and artwork</li><li>AniPM, for its episode catalogue and embedded player</li><li>YouTube (Google), for existing official video links and trailers. YouTube may set cookies.</li></ul>
    <p>The company hosting this website may also keep standard access logs.</p>`,
  terms: `<h2>Terms</h2>
    <p>Tsugi is free and provided as it is. Listings, air times and videos can be wrong, change or disappear without notice.</p>
    <h3>Using it</h3>
    <p>Episodes may play through the <a href="https://ani.nz/developers" target="_blank" rel="noopener">AniPM embedded player</a> or existing official YouTube links. Their respective terms apply. AniPM’s service is for personal, non-commercial viewing; do not scrape, bulk-download, bypass restrictions, or redistribute its streams or links. See <a href="https://ani.pm/terms" target="_blank" rel="noopener">AniPM’s terms</a> and <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube’s terms</a>.</p>
    <h3>Rights</h3>
    <p>Anime titles, artwork and video belong to their owners. Tsugi is not affiliated with AniList, YouTube or any studio or channel.</p>
    <h3>Age</h3>
    <p>Titles AniList marks as adult are left out. Other titles can still include mature themes.</p>`,
};
const showText = name => { $('text').innerHTML = TEXT[name] || '<h2>Page not found</h2><p>This address does not match any page.</p><p><a class="btn" href="#/">Go to the home page</a></p>'; };
