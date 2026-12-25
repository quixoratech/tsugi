'use strict';
/* AniList access, the saved list, the browse grid and the details panel.

   Shared helpers live in core.js, which is loaded first. This file is the one place
   that pulls them out of window.TsugiCore into plain globals, so every later script
   (fx, home, watch, search, pages, main) can use them without redeclaring anything.
   See "Script load order" in README.md before reordering the <script> tags. */

const {
  STATUSES, FORMATS, GENRES, KEYS,
  esc, safeUrl, safeCssUrl, color, nameOf, titleCase, plainText, https,
  epNumber, normalizeAniEpisodes, resolveEpisode, langForEpisode, adaptAniState,
  sources, services,
  parseList, listDocument, parseListDocument,
  parsePast, historyEntry, continueItems, historyItems,
  browseHash, parseBrowseFilters,
  seasonAt, wait, ago, mmss, collectAirings, chunk,
  createApi, createStore,
} = TsugiCore;

const API = 'https://graphql.anilist.co';
const STORE = KEYS.list;
const PER_PAGE = 30;

const $ = id => document.getElementById(id);

/* ---------- API ---------- */

const CARD = 'id title{romaji english native} coverImage{medium large extraLarge color} averageScore episodes duration format status seasonYear externalLinks{site url type notes language isDisabled}';

/* AniList limits requests per minute, so identical requests share one in-flight call,
   results are reused for 15 minutes (including after a reload), and a saved answer is
   shown while a newer one loads or if AniList cannot answer at all. The cache is
   hydrated lazily and written while the browser is idle (see core.js). */
const store = createStore(window);
const api = createApi({
  fetchImpl: (url, init) => fetch(url, init),
  storage: store,
  endpoint: API,
});
const gql = (query, variables) => api.gql(query, variables);
const instant = (query, variables, show) => api.instant(query, variables, show);

// Nothing queued is lost when the page goes away or the app is backgrounded.
addEventListener('pagehide', () => api.flush());
document.addEventListener('visibilitychange', () => { if (document.hidden) api.flush(); });

const nowSeason = seasonAt(0), nextSeason = seasonAt(1);
const TABS = {
  trending: { label: 'Trending', vars: { sort: ['TRENDING_DESC'] } },
  popular: { label: 'Popular', vars: { sort: ['POPULARITY_DESC'] } },
  season: { label: `${titleCase(nowSeason.season)} ${nowSeason.year}`, vars: { sort: ['POPULARITY_DESC'], season: nowSeason.season, year: nowSeason.year } },
  next: { label: `${titleCase(nextSeason.season)} ${nextSeason.year}`, vars: { sort: ['POPULARITY_DESC'], season: nextSeason.season, year: nextSeason.year } },
  added: { label: 'Newly added', vars: { sort: ['ID_DESC'] } },
  free: { label: 'Watch for Free on YouTube', vars: { sort: ['POPULARITY_DESC'], licensed: [13] } }, // 13 is YouTube on AniList
  top: { label: 'Top rated', vars: { sort: ['SCORE_DESC'] } },
};

/* ---------- Saved list ---------- */

function readList() {
  return parseList(store.get(STORE));
}
let list = readList();
const preview = new Map(); // title and cover only, for the loading state
const known = new Map(); // anime seen this session, so any card can be added

function saveList() {
  if (!store.put(STORE, [...list.values()])) toast('This browser is blocking storage, so changes will be lost on reload.');
  refreshMarks();
}
function addToList(id, status = 'planned') {
  const m = known.get(id);
  if (!m) return;
  list.set(id, {
    id, title: nameOf(m), cover: (m.coverImage && m.coverImage.large) || '',
    format: m.format || '', episodes: m.episodes || null, duration: m.duration || 24,
    status: 'planned', progress: 0, score: 0, updated: Date.now(),
  });
  update(id, { status });
}
function update(id, change) {
  const e = list.get(id);
  if (!e) return;
  const was = e.status;
  Object.assign(e, change, { updated: Date.now() });
  if (change.status === 'completed' && e.episodes) e.progress = e.episodes;
  if ('progress' in change) {
    e.progress = Math.max(0, Math.min(e.progress, e.episodes ?? Infinity));
    if (e.episodes && e.progress === e.episodes) e.status = 'completed';
    else if (e.progress > 0 && (e.status === 'planned' || e.status === 'completed')) e.status = 'watching';
  }
  saveList();
  if (e.status === 'completed' && was !== 'completed') celebrate(e.title);
}
/* Removal is the one place where waiting for an animation is worth it: the row folds
   away, then the list re-renders underneath it. Reduced motion removes it at once. */
const REMOVE_MS = () => (calm.matches ? 0 : 200);
function remove(id) {
  const e = list.get(id);
  if (!e) return;
  const row = document.querySelector(`.row [data-del="${id}"]`)?.closest('.row');
  if (row?.classList.contains('leaving')) return;
  const finish = () => {
    list.delete(id);
    saveList();
    toast(`Removed ${e.title}`, () => { list.set(id, e); saveList(); });
  };
  if (!row) return finish();
  row.classList.add('leaving');
  setTimeout(finish, REMOVE_MS());
}

/* ---------- Toasts ---------- */

let toastTimer, undo = null, lastToast = { text: '', at: 0 };
/* `dedupe` drops an identical message that is already on screen. The global error
   handlers below therefore cannot stack a dozen copies of the same warning. */
function toast(text, onUndo = null, { dedupe = false } = {}) {
  const now = Date.now();
  if (dedupe && text === lastToast.text && now - lastToast.at < 8000) return;
  lastToast = { text, at: now };
  // A modal dialog hides everything outside it, so the toast moves inside while one is open.
  (dialogOpen() ? detail : document.body).append($('toast'));
  undo = onUndo;
  $('toast').innerHTML = `<span>${esc(text)}</span>${onUndo ? '<button data-undo>Undo</button>' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; undo = null; }, onUndo ? 6000 : 3500);
}
let errorAt = 0;
// One calm message per burst of uncaught errors, never a wall of them.
function reportError() {
  const now = Date.now();
  if (now - errorAt < 15000) return;
  errorAt = now;
  toast('Something went wrong. Reload the page if it looks stuck.', null, { dedupe: true });
}

/* ---------- Shared markup ---------- */

const options = (obj, selected) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(selected) === k ? ' selected' : ''}>${v}</option>`).join('');
const statusSelect = e => `<select data-status="${e.id}" aria-label="Status for ${esc(e.title)}">${options(STATUSES, e.status)}</select>`;
const scoreSelect = e => `<select data-score="${e.id}" aria-label="Your score for ${esc(e.title)}"><option value="0">Score</option>${Array.from({ length: 10 }, (_, i) => 10 - i).map(n => `<option value="${n}"${e.score === n ? ' selected' : ''}>${n}/10</option>`).join('')}</select>`;
const progress = e => {
  // The meter is the same number as the counter, so it is decorative for assistive tech.
  const pct = e.episodes ? Math.min(100, (e.progress / e.episodes) * 100) : (e.progress ? 100 : 0);
  return `<div class="prog">
  <button class="icon" data-step="-1" data-id="${e.id}" aria-label="One episode less" ${e.progress === 0 ? 'disabled' : ''}>−</button>
  <span>${e.progress} / ${e.episodes ?? '?'}</span>
  <button class="icon" data-step="1" data-id="${e.id}" aria-label="One episode more" ${e.progress === e.episodes ? 'disabled' : ''}>+</button>
  <span class="pmeter" aria-hidden="true"><i style="--p:${pct.toFixed(1)}%"></i></span></div>`;
};

function metaLine(m) {
  const bits = [FORMATS[m.format], m.seasonYear, m.episodes > 1 && `${m.episodes} eps`, m.averageScore && `${m.averageScore}%`];
  return bits.filter(Boolean).join(', ');
}
function card(m, priority = false) {
  known.set(m.id, m);
  const watchable = sources(m).length;
  // Quick actions: the poster opens details, ▶ starts watching, + saves it.
  return `<article class="card"><a href="#/anime/${m.id}">
    <div class="cover" style="--c:${color(m.coverImage.color)}"><img src="${safeUrl(m.coverImage.medium || m.coverImage.large)}" width="220" height="330" alt="" loading="${priority ? 'eager' : 'lazy'}" fetchpriority="${priority ? 'high' : 'low'}" decoding="async">${watchable ? '<span class="plays">▶ Full episodes</span>' : ''}${m.averageScore ? `<span class="score" aria-hidden="true">${m.averageScore}%</span>` : ''}</div>
    <h3>${esc(nameOf(m))}</h3><p class="meta">${esc(metaLine(m))}</p></a>
    ${watchable ? `<a class="quick" href="#/watch/${m.id}" aria-label="Start watching ${esc(nameOf(m))}"><span aria-hidden="true">▶</span></a>` : ''}
    <button class="add" data-add="${m.id}" aria-label="Add ${esc(nameOf(m))} to your list">+</button></article>`;
}
function refreshMarks() {
  $('list-count').textContent = list.size ? `(${list.size})` : '';
  document.querySelectorAll('[data-add]').forEach(b => {
    const id = +b.dataset.add, e = list.get(id);
    // `known` is only a session cache; never let a missing entry break every card.
    const m = known.get(id) || preview.get(id);
    b.classList.toggle('on', !!e);
    b.textContent = e ? '✓' : '+';
    b.setAttribute('aria-label', e ? `On your list: ${STATUSES[e.status]}. Open details` : `Add ${nameOf(m)} to your list`);
  });
  if (view === 'list') renderList();
  document.querySelectorAll('.track[data-for]').forEach(box => keepFocus(box, () => { box.innerHTML = trackControls(+box.dataset.for); }));
}
/* Re-rendering replaces the control that was just used; put focus back on its new copy. */
function keepFocus(root, render) {
  const a = document.activeElement;
  let sel = '';
  const escSel = v => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&'));
  if (a && root.contains(a)) for (const [k, v] of Object.entries(a.dataset)) sel += `[data-${k}="${escSel(v)}"]`;
  render();
  if (!sel) return;
  try { root.querySelector(sel)?.focus(); } catch { /* selector no longer valid: leaving focus alone is fine */ }
}

/* ---------- Browse ---------- */

let view = '', rendered = null, lastView = '#/', page = 1, runId = 0;
let filters = { tab: 'trending', q: '', genre: '', format: '', year: '' };

function setFilters(change, replace) {
  const hash = browseHash({ ...filters, ...change });
  if (replace) { history.replaceState(null, '', hash); route(); }
  else location.hash = hash;
}

const GRID_QUERY = `query($page:Int,$perPage:Int,$q:String,$sort:[MediaSort],$season:MediaSeason,$year:Int,$genre:String,$format:MediaFormat,$licensed:[Int]){
      Page(page:$page,perPage:$perPage){pageInfo{hasNextPage} media(type:ANIME,isAdult:false,search:$q,sort:$sort,season:$season,seasonYear:$year,genre:$genre,format:$format,licensedById_in:$licensed){${CARD}}}}`;

function gridVars(at) {
  const vars = { page: at, perPage: innerWidth < 681 ? 18 : PER_PAGE, ...(filters.q ? { q: filters.q, sort: ['SEARCH_MATCH'] } : TABS[filters.tab].vars) };
  if (filters.genre) vars.genre = filters.genre;
  if (filters.format) vars.format = filters.format;
  if (filters.year && !vars.year) vars.year = +filters.year;
  return vars;
}

/* Hovering or focusing "Load more" fetches the next page into the client cache, so the
   press resolves from memory. It costs one request the visitor was about to make
   anyway, and gql() already de-duplicates an in-flight request for the same page. */
let prefetched = '';
function prefetchNextPage() {
  if (!morePage) return;
  const at = page + 1, vars = gridVars(at), key = at + JSON.stringify(vars);
  if (key === prefetched) return;
  prefetched = key;
  gql(GRID_QUERY, vars).catch(() => { prefetched = ''; });
}
let morePage = false;

async function loadGrid(append) {
  const run = ++runId, grid = $('grid'), msg = $('grid-msg'), more = $('more');
  page = append ? page + 1 : 1;
  msg.innerHTML = '';
  more.disabled = true;
  more.textContent = 'Loading…';
  if (!append) {
    more.hidden = true;
    grid.innerHTML = '<div class="card skel"><div class="cover"></div></div>'.repeat(innerWidth < 681 ? 6 : 12);
  }
  // Search looks through everything, so the tab's season and sort do not apply to it.
  const vars = gridVars(page);
  try {
    await instant(GRID_QUERY, vars, ({ Page }) => {
      if (run !== runId) return;
      if (!append) grid.innerHTML = '';
      // Rankings can shift between pages, which would repeat a title.
      const seen = new Set([...grid.querySelectorAll('[data-add]')].map(b => +b.dataset.add));
      const items = Page.media.filter(m => !seen.has(m.id) && (filters.q || filters.tab !== 'free' || sources(m).length));
      grid.insertAdjacentHTML('beforeend', items.map((m, i) => card(m, !append && i < (innerWidth < 681 ? 3 : 4))).join(''));
      reveal(grid);
      more.hidden = !Page.pageInfo.hasNextPage;
      morePage = !!Page.pageInfo.hasNextPage;
      if (!grid.children.length) msg.innerHTML = emptyState({
        glyph: '⌕',
        title: 'No anime matches',
        text: 'Try a different spelling, or clear a filter or two.',
        actions: [{ label: 'Clear search and filters', act: 'clear' }, { label: 'Back to trending', href: '#/browse' }],
      });
      refreshMarks();
    });
  } catch (err) {
    if (run !== runId) return;
    if (append) page--; else grid.innerHTML = '';
    more.hidden = true;
    morePage = false;
    msg.innerHTML = `<div class="msg"><p>${esc(err.message)}</p><button class="btn" data-retry="${append ? 'more' : 'grid'}">Try again</button></div>`;
  }
  more.disabled = false;
  more.textContent = 'Load more';
}

function renderBrowse() {
  $('tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button data-tab="${k}" aria-pressed="${!filters.q && k === filters.tab}">${t.label}</button>`).join('');
  $('genre').value = filters.genre;
  $('format').value = filters.format;
  $('year').value = filters.year;
  // The two season tabs already fix the year.
  $('year').hidden = !filters.q && !!TABS[filters.tab].vars.year;
  $('free-note').hidden = !!filters.q || filters.tab !== 'free';
  pill($('tabs'));
  if (document.activeElement !== $('q')) $('q').value = filters.q;
  $('result-title').hidden = !filters.q;
  $('result-title').textContent = `Results for “${filters.q}”`;
  loadGrid();
}

/* ---------- My list ---------- */

let listTab = 'all';
function renderList() {
  const all = [...list.values()].sort((a, b) => b.updated - a.updated);
  const count = k => k === 'all' ? all.length : all.filter(e => e.status === k).length;
  keepFocus($('list-tabs'), () => {
    $('list-tabs').innerHTML = Object.entries({ all: 'All', ...STATUSES }).map(([k, v]) => `<button data-listtab="${k}" aria-pressed="${k === listTab}">${v} ${count(k)}</button>`).join('');
  });
  pill($('list-tabs'));
  renderStats(all);
  const rows = all.filter(e => listTab === 'all' || e.status === listTab);
  keepFocus($('rows'), () => {
    $('rows').innerHTML = rows.map(e => `<article class="row">
      <a href="#/anime/${e.id}" tabindex="-1" aria-hidden="true"><img src="${safeUrl(e.cover)}" width="56" height="80" alt="" loading="lazy"></a>
      <div><a class="name" href="#/anime/${e.id}">${esc(e.title)}</a><p class="meta">${esc(FORMATS[e.format] || '')}</p></div>
      ${progress(e)}<div class="r-status">${statusSelect(e)}</div><div class="r-score">${scoreSelect(e)}</div>
      <button class="icon r-del" data-del="${e.id}" aria-label="Remove ${esc(e.title)}">×</button></article>`).join('')
      || (all.length
        ? emptyState({ glyph: '✓', title: `Nothing under “${STATUSES[listTab]}” yet`, text: 'Pick another filter above to see the rest of your list.' })
        : emptyState({
          glyph: '次',
          title: 'Your list is empty',
          text: 'Press + on any anime to save it here, then count episodes as you watch.',
          actions: [{ label: 'Browse anime', href: '#/browse' }, { label: 'Watch for free on YouTube', href: '#/browse?tab=free' }],
        }));
  });
}

let shown = {};
function renderStats(all) {
  $('stats').hidden = $('pick').hidden = !all.length;
  if (!all.length) return;
  const eps = all.reduce((n, e) => n + e.progress, 0);
  const mins = all.reduce((n, e) => n + e.progress * e.duration, 0);
  const scored = all.filter(e => e.score);
  // Named `totals`, not `now`: `now` is the player state in watch.js.
  const totals = { Anime: all.length, Episodes: eps, Hours: Math.round(mins / 60), 'Average score': scored.length ? +(scored.reduce((n, e) => n + e.score, 0) / scored.length).toFixed(1) : 0 };
  if (!scored.length) delete totals['Average score'];
  $('stats').innerHTML = `<dl>${Object.keys(totals).map(k => `<div><dt>${k}</dt><dd data-stat="${k}">${totals[k] || '0'}</dd></div>`).join('')}</dl>
    <div class="bar" aria-hidden="true">${Object.keys(STATUSES).map(k => `<i class="s-${k}" style="flex-grow:${all.filter(e => e.status === k).length}"></i>`).join('')}</div>`;
  $('stats').querySelectorAll('[data-stat]').forEach(el => countUp(el, shown[el.dataset.stat] || 0, totals[el.dataset.stat]));
  shown = totals;
}

/* Exports a versioned document. Older Tsugi versions wrote a bare array; both are
   accepted on import, so nobody loses a list (see README: Saved data). */
function exportList() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(listDocument(list.values()), null, 2)], { type: 'application/json' }));
  a.download = 'tsugi-list.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importList(file) {
  try {
    const { items, legacy } = parseListDocument(await file.text());
    items.forEach(e => list.set(e.id, e));
    saveList();
    toast(`Imported ${items.length} anime${legacy ? ' from an older export' : ''}`);
  } catch {
    toast('That file is not a list exported from Tsugi.');
  }
}

/* ---------- Details ---------- */

const detail = $('detail');
let detailMedia = null, detailRun = 0;

function trackControls(id) {
  const e = list.get(id);
  if (!e) return `<button class="btn" data-detail-add="planned" data-id="${id}">Plan to watch</button><button class="btn quiet" data-detail-add="watching" data-id="${id}">Watching</button><button class="btn quiet" data-detail-add="completed" data-id="${id}">Completed</button>`;
  return `${statusSelect(e)}${progress(e)}${scoreSelect(e)}<button class="btn quiet" data-del="${id}">Remove</button>`;
}
const CLOSE = '<button class="icon close" data-close aria-label="Close">×</button>';

/* <dialog>.showModal() is the baseline (Safari 15.4+). Older engines have no
   HTMLDialogElement at all - not even an `open` property - so "is the panel open?" is
   answered from the attribute, and an equivalent fixed panel is shown instead. */
const dialogOpen = () => detail.hasAttribute('open');
function openDialog() {
  if (dialogOpen()) return;
  if (typeof detail.showModal === 'function') { detail.showModal(); return; }
  detail.setAttribute('open', '');
  detail.setAttribute('aria-modal', 'true');
  detail.classList.add('dialog-fallback');
}
function closeDialog() {
  if (!dialogOpen()) return;
  detail.classList.remove('dialog-fallback');
  detail.removeAttribute('aria-modal');
  if (typeof detail.close === 'function') detail.close();
  else detail.removeAttribute('open');
}

async function openDetail(id) {
  const run = ++detailRun;
  detailMedia = null;
  const seen = known.get(id) || preview.get(id);
  detail.innerHTML = seen ? `${CLOSE}<div class="banner" style="--c:${color(seen.coverImage.color)}"></div><div class="d-body"><div><img class="d-cover" src="${safeUrl(seen.coverImage.large)}" width="220" height="330" alt=""></div>
    <div class="d-main"><h2 id="d-title">${esc(nameOf(seen))}</h2><p class="native">Loading…</p></div></div>`
    : `${CLOSE}<div class="banner"></div><div class="msg"><p id="d-title">Loading…</p></div>`;
  openDialog();
  detail.scrollTop = 0;
  try {
    const { Media: m } = await gql(`query($id:Int){Media(id:$id,type:ANIME,isAdult:false){${CARD} bannerImage description(asHtml:false) season source genres synonyms siteUrl
      studios(isMain:true){nodes{name}} nextAiringEpisode{episode airingAt} trailer{id site} streamingEpisodes{url}
      relations{edges{relationType node{id type isAdult title{romaji english native} coverImage{large}}}}
      characters(perPage:8,sort:[ROLE,RELEVANCE]){edges{role node{name{full} image{medium}} voiceActors(language:JAPANESE){name{full}}}}
      recommendations(perPage:8,sort:RATING_DESC){nodes{mediaRecommendation{id type isAdult title{romaji english native} coverImage{large}}}}}}`, { id });
    if (run !== detailRun || !dialogOpen()) return;
    detailMedia = m;
    known.set(m.id, m);
    noteViewed(m);
    document.title = `${nameOf(m)} · Tsugi`;
    const next = m.nextAiringEpisode;
    const watchSources = sources(m), watchServices = services(m);
    const facts = {
      'Next episode': next && `Episode ${next.episode}, ${new Date(next.airingAt * 1000).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`,
      'Average score': m.averageScore && `${m.averageScore}%`,
      Watch: watchSources.length ? `Plays here from ${watchSources[0].name}` : watchServices.length ? `On ${watchServices[0].site}${watchServices.length > 1 ? ` and ${watchServices.length - 1} more` : ''}` : 'No official stream listed',
      Format: FORMATS[m.format],
      Episodes: m.episodes,
      Length: m.duration && `${m.duration} min`,
      Status: titleCase(m.status),
      Season: m.season ? `${titleCase(m.season)} ${m.seasonYear || ''}` : m.seasonYear,
      Studio: m.studios.nodes.map(s => s.name).join(', '),
      Source: titleCase(m.source),
      'Also called': [...new Set([m.title.romaji, ...m.synonyms])].filter(t => t && t !== nameOf(m)).slice(0, 3).join(' / '),
    };
    const recs = m.recommendations.nodes.map(n => n.mediaRecommendation).filter(r => r && r.type === 'ANIME' && !r.isAdult).slice(0, 5);
    const video = m.trailer?.site === 'youtube' && /^[\w-]+$/.test(m.trailer.id) ? m.trailer.id : '';
    const related = m.relations.edges.filter(e => e.node.type === 'ANIME' && !e.node.isAdult && ['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE'].includes(e.relationType)).slice(0, 10);
    const canWatch = watchSources.length || watchServices.length || m.streamingEpisodes.length;
    const mini = (r, label) => `<a href="#/anime/${r.id}"><img src="${safeUrl(r.coverImage.large)}" width="220" height="330" alt="" loading="lazy">${label ? `<small>${label}</small>` : ''}${esc(nameOf(r))}</a>`;
    related.concat(recs.map(node => ({ node }))).forEach(e => { if (!known.has(e.node.id)) preview.set(e.node.id, e.node); });
    detail.innerHTML = `${CLOSE}<div class="banner" style="--c:${color(m.coverImage.color)}"></div>
      <div class="d-body"><div><img class="d-cover" src="${safeUrl(m.coverImage.large)}" width="220" height="330" alt="">
        <dl class="facts">${Object.entries(facts).filter(f => f[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>
      <div class="d-main"><h2 id="d-title">${esc(nameOf(m))}</h2><p class="native" lang="ja">${esc(m.title.native)}</p>
        <div class="d-links">${canWatch ? `<a class="btn go" href="#/watch/${m.id}">▶ ${watchSources.length ? 'Watch now' : 'Where to watch'}</a>` : ''}${video ? `<button class="btn quiet" data-trailer="${video}">Play trailer</button>` : ''}<button class="btn quiet" data-share="${m.id}">Share</button></div>
        <div class="track" data-for="${m.id}">${trackControls(m.id)}</div>
        <p class="desc">${esc(plainText(m.description) || 'No description yet.')}</p>
        <p class="chips">${m.genres.map(g => `<a href="#/browse?genre=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</p>
        ${m.characters.edges.length ? `<h3>Characters and voices</h3><ul class="cast">${m.characters.edges.map(e => `<li><img src="${safeUrl(e.node.image.medium)}" width="48" height="72" alt="" loading="lazy"><span><b>${esc(e.node.name.full)}</b><small>${esc(e.voiceActors[0]?.name.full || titleCase(e.role))}</small></span></li>`).join('')}</ul>` : ''}
        ${related.length ? `<h3>Same story</h3><div class="recs">${related.map(e => mini(e.node, titleCase(e.relationType))).join('')}</div>` : ''}
        ${recs.length ? `<h3>If you like this</h3><div class="recs">${recs.map(r => mini(r)).join('')}</div>` : ''}
        <p class="more-info"><a href="${safeUrl(m.siteUrl)}" target="_blank" rel="noopener">More on AniList</a></p>
      </div></div>`;
    // The banner is set through the CSSOM with a strictly validated https URL, never by
    // pasting a remote string into a style attribute (see README: security notes).
    const art = safeCssUrl(m.bannerImage);
    if (art) detail.querySelector('.banner').style.backgroundImage = art;
    detail.querySelector('[data-close]').focus();
  } catch (err) {
    if (run !== detailRun) return;
    detail.innerHTML = `${CLOSE}<div class="banner"></div><div class="msg"><p id="d-title">${esc(err.message)}</p><button class="btn" data-retry="detail">Try again</button></div>`;
  }
}
const closeDetail = () => { if (location.hash === lastView) route(); else location.hash = lastView; };
